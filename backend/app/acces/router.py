from psycopg2.errors import ForeignKeyViolation
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.acces.schemas import (
    AccesJournalOut,
    BadgeageRequest,
    DefiOut,
    DefiRequest,
    EntreeJournalAccesOut,
)
from app.acces.service import (
    generer_defi_pour_carte,
    inserer_badgeage,
    lister_acces,
    verifier_reponse_defi,
)
from app.auth.dependencies import (
    exiger_role,
    exiger_type_terminal,
    terminal_authentifie,
    zone_du_terminal,
)
from app.auth.schemas import EmployeConnecte, TerminalAuthentifie
from app.cartes.service import get_id_carte_par_uid
from app.core.config import settings
from app.core.limitation import LimiteurDebit
from db.connection import get_db
from ia.scorer import scorer_et_alerter_acces

router = APIRouter(tags=["acces"])

# Seuls un lecteur fixe et un téléphone en émulation de carte ouvrent une
# porte. Un terminal de paiement n'a rien à faire là, et l'inverse est
# vrai pour la monétique.
_LECTEURS = ("lecteur_rfid", "smartphone_nfc")

_limiteur_defi = LimiteurDebit(
    maximum=settings.limite_defi_par_minute, fenetre_secondes=60
)


@router.post("/acces/defi", response_model=DefiOut)
def obtenir_defi(
    requete: DefiRequest,
    terminal: TerminalAuthentifie = Depends(terminal_authentifie),
) -> DefiOut:
    """Étape 1 du badgeage : le lecteur demande un défi pour cette carte,
    à usage unique (30 s). La carte y répond localement (sa clé
    diversifiée ne quitte jamais la carte), la réponse est envoyée avec
    POST /acces.

    La route était ouverte à tous et sans limite : n'importe qui pouvait
    réclamer des défis en rafale pour l'UID d'autrui — écrasant le défi
    en attente, donc bloquant ses badgeages — et faire enfler la mémoire
    du serveur au passage. Elle exige désormais un terminal authentifié
    et compte ses demandes.

    Le POST remplace le GET pour la même raison qui interdit les secrets
    en URL : rien de ce qui identifie le terminal ne doit finir dans un
    journal d'accès ou un historique de navigation.

    Ouverte à tous les types de terminaux : un terminal de paiement doit
    lui aussi pouvoir authentifier une carte. C'est l'opération qui suit
    — badger ou débiter — qui vérifie que le matériel est le bon.
    """
    if not _limiteur_defi.autorise(terminal.id_terminal):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Trop de défis demandés par ce terminal, réessayez dans une minute",
            headers={"Retry-After": "60"},
        )

    try:
        defi = generer_defi_pour_carte(
            terminal.id_terminal, requete.uid_carte, settings.defis_max_en_attente
        )
    except MemoryError:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Trop de défis en attente, réessayez dans quelques secondes",
            headers={"Retry-After": "5"},
        )

    return DefiOut(defi=defi.hex())


@router.post("/acces", response_model=AccesJournalOut)
def badger(
    requete: BadgeageRequest,
    db: Session = Depends(get_db),
    terminal: TerminalAuthentifie = Depends(exiger_type_terminal(*_LECTEURS)),
) -> AccesJournalOut:
    if not settings.anti_clonage_cle_maitre_hex:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="Anti-clonage non configuré (cle_maitre absente)")

    cle_maitre = bytes.fromhex(settings.anti_clonage_cle_maitre_hex)
    if not verifier_reponse_defi(
        cle_maitre, terminal.id_terminal, requete.uid_carte, bytes.fromhex(requete.reponse_defi)
    ):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Carte non authentifiée (défi anti-clonage invalide, expiré, ou absent)")

    id_carte = get_id_carte_par_uid(db, requete.uid_carte)
    if id_carte is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Carte inconnue")

    id_zone = zone_du_terminal(terminal, requete.id_zone)

    try:
        resultat = inserer_badgeage(db, id_carte, id_zone, terminal.id_terminal, requete.sens)
    except DBAPIError as exc:
        db.rollback()
        # Une zone inexistante remontait en violation de clé étrangère non
        # capturée, donc en 500 : une erreur d'appel présentée comme une
        # panne serveur. Seul un terminal mobile peut encore la provoquer,
        # puisque lui seul choisit sa zone.
        if isinstance(exc.orig, ForeignKeyViolation):
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Zone {id_zone} inconnue",
            )
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Erreur interne lors de l'enregistrement du badgeage",
        )

    db.commit()

    # Best-effort, même logique que côté paiement : le scoring ne doit
    # jamais faire échouer un badgeage déjà tranché par le trigger DB.
    try:
        scorer_et_alerter_acces(db, resultat["id_acces"])
        db.commit()
    except Exception:
        db.rollback()

    return AccesJournalOut(**resultat)


@router.get("/acces", response_model=list[EntreeJournalAccesOut])
def lister(
    limite: int = Query(100, ge=1, le=1000),
    id_zone: int | None = Query(None, gt=0),
    resultat: str | None = Query(None, pattern="^(autorise|refuse)$"),
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite", "superviseur")),
) -> list[EntreeJournalAccesOut]:
    """Journal des passages. Réservé à l'encadrement : la liste dit qui
    est passé où et quand, ce qui n'a pas à être lisible par tous."""
    return [EntreeJournalAccesOut(**e) for e in lister_acces(db, limite, id_zone, resultat)]
