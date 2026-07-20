from datetime import datetime

from pydantic import BaseModel


class EntreeAuditOut(BaseModel):
    id_audit: int
    id_acteur: int | None
    type_acteur: str
    action: str
    cible_table: str | None
    id_cible: int | None
    donnees_avant: dict | None
    donnees_apres: dict | None
    hash_precedent: str
    hash_courant: str
    horodatage: datetime


class VerificationIntegriteOut(BaseModel):
    integre: bool
    premiere_anomalie_id_audit: int | None


class CheckpointOut(BaseModel):
    id_checkpoint: int
    id_audit_couvert: int
    hash_courant_couvert: str
    empreinte_cle_publique: str
    horodatage: datetime
