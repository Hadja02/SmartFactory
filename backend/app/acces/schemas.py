from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class DefiRequest(BaseModel):
    uid_carte: str = Field(min_length=4, max_length=64)


class DefiOut(BaseModel):
    defi: str  # hex, à usage unique, expire vite (cf. acces/service.py)


class BadgeageRequest(BaseModel):
    uid_carte: str = Field(min_length=4, max_length=64)
    sens: Literal["entree", "sortie"]
    # hex — preuve anti-clonage, réponse au défi obtenu via POST /acces/defi
    reponse_defi: str = Field(min_length=64, max_length=64, pattern=r"^[0-9a-fA-F]+$")
    # Renseigné uniquement par un terminal mobile, qui n'a pas de zone
    # fixe en base. Ignoré pour un lecteur rattaché à une zone : c'est
    # l'inscription du terminal qui fait foi, pas ce que l'appelant dit.
    id_zone: int | None = Field(default=None, gt=0)


class AccesJournalOut(BaseModel):
    id_acces: int
    resultat: str
    motif_refus: str | None
    horodatage: datetime


class EntreeJournalAccesOut(BaseModel):
    id_acces: int
    id_carte: int
    uid_carte: str
    id_zone: int
    nom_zone: str
    terminal_id: str
    sens: str
    resultat: str
    motif_refus: str | None
    horodatage: datetime
    matricule: str | None
