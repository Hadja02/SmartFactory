from datetime import date

from pydantic import BaseModel


class EmployeOut(BaseModel):
    id_employe: int
    matricule: str
    nom: str
    prenom: str
    email: str
    poste: str | None
    departement: str | None
    role: str
    date_embauche: date
    actif: bool
