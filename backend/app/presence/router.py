from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.acces.service import verifier_reponse_defi
from app.auth.dependencies import exiger_role, exiger_type_terminal, get_utilisateur_courant
from app.auth.schemas import EmployeConnecte, TerminalAuthentifie
from app.cartes.service import get_carte_active_avec_porteur
from app.core.config import settings
from app.presence.schemas import PointageRequest, PresenceDetailleOut, PresenceOut
from app.presence.service import badger_presence, lister_presence, lister_presence_globale
from db.connection import get_db

router = APIRouter(prefix="/presence", tags=["presence"])

_LECTEURS = ("lecteur_rfid", "smartphone_nfc")


@router.post("/badger", response_model=PresenceOut)
def badger(
    requete: PointageRequest,
    db: Session = Depends(get_db),
    terminal: TerminalAuthentifie = Depends(exiger_type_terminal(*_LECTEURS)),
) -> PresenceOut:
    """Pointe l'entrée ou la sortie de la journée.

    La route ne demandait qu'un jeton : chacun pouvait donc pointer
    depuis n'importe quel navigateur, ce qui vide de son sens un système
    de pointage par badge. Elle exige désormais ce qu'un pointage
    suppose — un lecteur reconnu, la carte présentée, et la preuve
    cryptographique que cette carte n'est pas un clone.

    Reste à bascule : ouvre la journée si aucune n'est ouverte, la ferme
    sinon.
    """
    if not settings.anti_clonage_cle_maitre_hex:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Anti-clonage non configuré (cle_maitre absente)",
        )

    cle_maitre = bytes.fromhex(settings.anti_clonage_cle_maitre_hex)
    if not verifier_reponse_defi(
        cle_maitre, terminal.id_terminal, requete.uid_carte, bytes.fromhex(requete.reponse_defi)
    ):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            detail="Carte non authentifiée (défi anti-clonage invalide, expiré, ou absent)",
        )

    carte = get_carte_active_avec_porteur(db, requete.uid_carte)
    if carte is None:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            detail="Carte inconnue, inactive, ou porteur désactivé",
        )

    resultat = badger_presence(db, carte["id_employe"])
    db.commit()
    return PresenceOut(**resultat)


@router.get("", response_model=list[PresenceDetailleOut])
def lister(
    date_jour: str | None = None,
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> list[PresenceDetailleOut]:
    """Vue encadrement : pointages de tout le personnel, filtrable par
    jour. Le tableau de bord RH n'avait aucune route à interroger et
    inventait ses chiffres — cas d'usage documenté (conception.docx §4.1)
    jamais couvert côté API."""
    return [PresenceDetailleOut(**p) for p in lister_presence_globale(db, date_jour)]


@router.get("/moi", response_model=list[PresenceOut])
def mon_historique(
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(get_utilisateur_courant),
) -> list[PresenceOut]:
    """Consultation de ses propres pointages — la lecture reste ouverte
    au porteur du jeton, elle n'engage rien."""
    return [PresenceOut(**p) for p in lister_presence(db, utilisateur.id_employe)]
