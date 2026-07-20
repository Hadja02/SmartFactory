from datetime import datetime

from pydantic import BaseModel, Field


class DroitAccesRequest(BaseModel):
    matricule_employe: str = Field(min_length=2, max_length=20)
    id_zone: int = Field(gt=0)
    date_fin: datetime | None = None  # None = permanent


class DroitAccesOut(BaseModel):
    id_droit: int
    id_employe: int
    id_zone: int
    date_debut: datetime
    date_fin: datetime | None
    actif: bool


class DroitDetailleOut(BaseModel):
    """Droit vu depuis une revue d'habilitations : qui, où, jusqu'à quand,
    et sur décision de qui."""

    id_droit: int
    id_employe: int
    matricule: str
    id_zone: int
    nom_zone: str
    date_debut: datetime
    date_fin: datetime | None
    actif: bool
    accorde_par: int | None
    matricule_accordant: str | None
