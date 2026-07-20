from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from app.auth.dependencies import get_utilisateur_courant
from app.auth.schemas import EmployeConnecte
from app.zones.schemas import ZoneOut
from app.zones.service import lister_zones
from db.connection import get_db

router = APIRouter(prefix="/zones", tags=["zones"])


@router.get("", response_model=list[ZoneOut])
def lister(
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(get_utilisateur_courant),
) -> list[ZoneOut]:
    """Référentiel des zones.

    Aucune route ne l'exposait, alors que badger et accorder un droit
    exigent tous deux un identifiant de zone : le tableau de bord devait
    coder la liste en dur, au risque de diverger de la base au premier
    ajout. Lecture ouverte à tout compte authentifié — un nom de zone et
    son niveau ne révèlent rien qu'un plan d'évacuation n'affiche déjà.
    """
    return [ZoneOut(**z) for z in lister_zones(db)]
