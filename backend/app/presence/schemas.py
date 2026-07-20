from datetime import date, datetime

from pydantic import BaseModel, Field


class PointageRequest(BaseModel):
    """Carte présentée au lecteur, avec sa preuve d'authenticité."""

    uid_carte: str = Field(min_length=4, max_length=64)
    # Réponse au défi obtenu via POST /acces/defi : le pointage engage
    # la paie, il mérite la même preuve qu'une ouverture de porte.
    reponse_defi: str = Field(min_length=64, max_length=64, pattern=r"^[0-9a-fA-F]+$")


class PresenceOut(BaseModel):
    id_presence: int
    heure_entree: datetime
    heure_sortie: datetime | None
    date_jour: date


class PresenceDetailleOut(PresenceOut):
    """Vue encadrement : le pointage et son pointeur."""

    id_employe: int
    matricule: str
    nom: str
    prenom: str
    departement: str | None
