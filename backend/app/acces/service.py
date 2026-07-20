from datetime import datetime, timedelta, timezone

from sqlalchemy import text
from sqlalchemy.orm import Session

from securite.anti_clonage import generer_defi, verifier_reponse

# ponytail: store en mémoire du process, pas partagé entre instances —
# suffisant pour ce projet (un seul process API). Passer à Redis/DB si
# un jour déployé multi-instance ; le défi a une durée de vie de 30s,
# donc l'impact d'un redémarrage est nul (le badgeage échoue, on
# redemande un défi).
#
# La clé porte le terminal *et* l'UID. Indexé sur le seul UID, un
# deuxième appel écrasait le défi en attente du premier : quiconque
# demandait un défi pour l'UID d'autrui faisait échouer ses badgeages
# légitimes, la carte répondant à un défi que le serveur n'attendait
# plus. Le magasin est de surcroît plafonné, faute de quoi un flot de
# demandes le faisait enfler sans fin.
_DUREE_VIE_DEFI = timedelta(seconds=30)
_defis_en_attente: dict[tuple[str, str], tuple[bytes, datetime]] = {}


def _purger_defis_expires(maintenant: datetime) -> None:
    expires = [cle for cle, (_, echeance) in _defis_en_attente.items() if echeance < maintenant]
    for cle in expires:
        del _defis_en_attente[cle]


def defis_en_attente() -> int:
    """Nombre de défis vivants — exposé pour les tests et la supervision."""
    _purger_defis_expires(datetime.now(timezone.utc))
    return len(_defis_en_attente)


def reinitialiser_defis() -> None:
    """Vide le magasin — réservé aux tests."""
    _defis_en_attente.clear()


def generer_defi_pour_carte(id_terminal: str, uid_carte: str, plafond: int) -> bytes:
    """Émet un défi pour ce couple terminal/carte.

    Lève `MemoryError` si le plafond est atteint alors que rien n'a
    expiré : mieux vaut refuser un badgeage de plus que laisser la
    mémoire du process filer.
    """
    maintenant = datetime.now(timezone.utc)
    _purger_defis_expires(maintenant)

    cle = (id_terminal, uid_carte)
    if cle not in _defis_en_attente and len(_defis_en_attente) >= plafond:
        raise MemoryError("plafond de défis en attente atteint")

    defi = generer_defi()
    _defis_en_attente[cle] = (defi, maintenant + _DUREE_VIE_DEFI)
    return defi


def verifier_reponse_defi(
    cle_maitre: bytes, id_terminal: str, uid_carte: str, reponse: bytes
) -> bool:
    """Consomme le défi (usage unique) qu'il soit valide ou non — un défi
    réutilisable serait rejouable."""
    entree = _defis_en_attente.pop((id_terminal, uid_carte), None)
    if entree is None:
        return False
    defi, expiration = entree
    if datetime.now(timezone.utc) > expiration:
        return False
    return verifier_reponse(cle_maitre, uid_carte, defi, reponse)


def inserer_badgeage(db: Session, id_carte: int, id_zone: int, terminal_id: str, sens: str) -> dict:
    """Insère toujours resultat='autorise' : le trigger DB
    verifier_autorisation_acces() décide s'il tient (droits, statut
    carte, anti-passback) ou le force à 'refuse' avec un motif. L'app
    ne pré-décide rien — la même logique doit s'appliquer qu'on appelle
    ce endpoint ou qu'on insère directement en SQL."""
    row = db.execute(
        text("""
            INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat)
            VALUES (:id_carte, :id_zone, :terminal_id, :sens, 'autorise')
            RETURNING id_acces, resultat, motif_refus, horodatage
        """),
        {"id_carte": id_carte, "id_zone": id_zone, "terminal_id": terminal_id, "sens": sens},
    ).mappings().first()
    return dict(row)


def lister_acces(
    db: Session,
    limite: int,
    id_zone: int | None = None,
    resultat: str | None = None,
) -> list[dict]:
    """Journal des passages, du plus récent au plus ancien.

    Aucune route ne permettait de le lire : la table se remplissait sans
    que personne puisse jamais la consulter autrement qu'en SQL direct.
    """
    conditions = []
    parametres: dict[str, object] = {"limite": limite}

    if id_zone is not None:
        conditions.append("a.id_zone = :id_zone")
        parametres["id_zone"] = id_zone
    if resultat is not None:
        conditions.append("a.resultat = :resultat")
        parametres["resultat"] = resultat

    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    rows = db.execute(
        text(f"""
            SELECT a.id_acces, a.id_carte, c.uid AS uid_carte, a.id_zone, z.nom_zone,
                   a.terminal_id, a.sens, a.resultat, a.motif_refus, a.horodatage,
                   e.matricule
            FROM accesjournal a
            JOIN carte c ON c.id_carte = a.id_carte
            JOIN zoneacces z ON z.id_zone = a.id_zone
            LEFT JOIN employe e ON e.id_employe = c.id_employe
            {where}
            ORDER BY a.horodatage DESC, a.id_acces DESC
            LIMIT :limite
        """),
        parametres,
    ).mappings().all()
    return [dict(r) for r in rows]
