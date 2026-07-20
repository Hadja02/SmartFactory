from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.alertes.schemas import AlerteOut, MiseAJourAlerteRequest
from app.alertes.service import get_alerte, lister_alertes, mettre_a_jour_statut
from app.audit.service import inserer_entree_audit
from app.auth.dependencies import exiger_role
from app.auth.schemas import EmployeConnecte
from db.connection import get_db

router = APIRouter(prefix="/alertes", tags=["alertes"])


@router.get("", response_model=list[AlerteOut])
def lister(
    statut: str | None = None,
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite", "superviseur")),
) -> list[AlerteOut]:
    return [AlerteOut(**a) for a in lister_alertes(db, statut)]


@router.patch("/{id_alerte}", response_model=AlerteOut)
def traiter(
    id_alerte: int,
    requete: MiseAJourAlerteRequest,
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite")),
) -> AlerteOut:
    alerte = get_alerte(db, id_alerte)
    if alerte is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Alerte introuvable")

    statut_avant = alerte["statut"]
    mettre_a_jour_statut(db, id_alerte, requete.statut, utilisateur.id_employe)
    inserer_entree_audit(
        db,
        id_acteur=utilisateur.id_employe,
        type_acteur=utilisateur.role,
        action="traitement_alerte",
        cible_table="alerteia",
        id_cible=id_alerte,
        donnees_avant={"statut": statut_avant},
        donnees_apres={"statut": requete.statut},
    )
    db.commit()

    return AlerteOut(**get_alerte(db, id_alerte))
