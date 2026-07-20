from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class AlerteOut(BaseModel):
    id_alerte: int
    type_alerte: str
    id_transaction: int | None
    id_accesjournal: int | None
    score_anomalie: float | None
    gravite: str
    statut: str
    created_at: datetime
    resolved_at: datetime | None


class MiseAJourAlerteRequest(BaseModel):
    statut: Literal["en_cours", "traitee", "faux_positif"]
