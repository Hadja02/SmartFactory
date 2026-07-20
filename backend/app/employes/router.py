from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.auth.dependencies import exiger_role
from app.auth.schemas import EmployeConnecte
from app.employes.schemas import EmployeOut
from app.employes.service import lister_employes
from db.connection import get_db

router = APIRouter(prefix="/employes", tags=["employes"])


@router.get("", response_model=list[EmployeOut])
def lister(
    inclure_inactifs: bool = Query(False),
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> list[EmployeOut]:
    """Annuaire du personnel pour l'encadrement.

    Le tableau de bord affichait un personnel inventé faute de route : la
    seule liste d'employés vivait dans seed.py, côté base. Lecture
    réservée à l'encadrement — un employé n'a pas à énumérer ses
    collègues, il a `/cartes/moi` et `/presence/moi` pour son périmètre.
    """
    return [EmployeOut(**e) for e in lister_employes(db, inclure_inactifs)]
