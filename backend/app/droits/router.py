from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit.service import inserer_entree_audit
from app.auth.dependencies import exiger_role
from app.auth.schemas import EmployeConnecte
from app.auth.service import get_id_employe_par_matricule
from app.droits.schemas import DroitAccesOut, DroitAccesRequest, DroitDetailleOut
from app.droits.service import (
    a_droit_actif,
    accorder_droit,
    get_droit,
    lister_droits,
    revoquer_droit,
)
from db.connection import get_db

router = APIRouter(prefix="/droits", tags=["droits"])


@router.get("", response_model=list[DroitDetailleOut])
def lister(
    id_zone: int | None = Query(None, gt=0),
    inclure_inactifs: bool = Query(False),
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> list[DroitDetailleOut]:
    """Habilitations en vigueur. Sans cette lecture, un droit accordé
    n'était visible nulle part : impossible de passer en revue qui a
    accès à quoi sans ouvrir la base."""
    return [
        DroitDetailleOut(**d)
        for d in lister_droits(db, id_zone, actifs_seulement=not inclure_inactifs)
    ]


@router.post("", response_model=DroitAccesOut)
def accorder(
    requete: DroitAccesRequest,
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> DroitAccesOut:
    if requete.date_fin is not None and requete.date_fin <= datetime.now(timezone.utc):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail="date_fin doit être dans le futur")

    # Un superviseur ne peut déléguer que ce qu'il a lui-même — sans ce
    # contrôle, n'importe quel superviseur pouvait accorder l'accès à
    # une zone niveau 5 (Salle serveurs) qu'il ne peut lui-même pas
    # atteindre. admin_securite n'est pas borné : il peut déjà tout
    # auditer/révoquer, restreindre ses octrois n'ajouterait rien.
    if utilisateur.role == "superviseur" and not a_droit_actif(db, utilisateur.id_employe, requete.id_zone):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="Un superviseur ne peut déléguer que les zones auxquelles il a lui-même accès",
        )

    id_employe = get_id_employe_par_matricule(db, requete.matricule_employe)
    if id_employe is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Employé introuvable ou inactif")

    try:
        droit = accorder_droit(db, id_employe, requete.id_zone, utilisateur.id_employe, requete.date_fin)
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Un droit actif existe déjà pour cet employé sur cette zone")

    inserer_entree_audit(
        db,
        id_acteur=utilisateur.id_employe,
        type_acteur=utilisateur.role,
        action="octroi_droit_acces",
        cible_table="droitacces",
        id_cible=droit["id_droit"],
        donnees_apres={"id_employe": id_employe, "id_zone": requete.id_zone, "date_fin": str(requete.date_fin)},
    )
    db.commit()

    return DroitAccesOut(**droit)


@router.delete("/{id_droit}", status_code=status.HTTP_204_NO_CONTENT)
def reprendre(
    id_droit: int,
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> None:
    """Retire un droit d'accès.

    L'API savait accorder mais pas reprendre : un accès temporaire
    octroyé par erreur — ou devenu injustifié — ne se retirait qu'en SQL
    direct, hors de toute traçabilité. Le droit est désactivé, pas
    supprimé : l'octroi initial reste lisible dans l'historique.
    """
    droit = get_droit(db, id_droit)
    if droit is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Droit introuvable")
    if not droit["actif"]:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Ce droit est déjà inactif")

    # Même borne qu'à l'octroi : un superviseur n'intervient que sur les
    # zones qu'il détient lui-même, sans quoi il pourrait retirer à
    # quiconque l'accès à une zone qui ne le regarde pas.
    if utilisateur.role == "superviseur" and not a_droit_actif(
        db, utilisateur.id_employe, droit["id_zone"]
    ):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="Un superviseur ne peut reprendre un droit que sur les zones auxquelles il a lui-même accès",
        )

    revoquer_droit(db, id_droit)
    inserer_entree_audit(
        db,
        id_acteur=utilisateur.id_employe,
        type_acteur=utilisateur.role,
        action="reprise_droit_acces",
        cible_table="droitacces",
        id_cible=id_droit,
        donnees_avant={"actif": True, "id_employe": droit["id_employe"], "id_zone": droit["id_zone"]},
        donnees_apres={"actif": False},
    )
    db.commit()
