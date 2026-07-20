from pydantic import BaseModel


class ZoneOut(BaseModel):
    id_zone: int
    nom_zone: str
    niveau_securite: int
    description: str | None
