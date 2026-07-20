from datetime import date
from decimal import Decimal

from pydantic import BaseModel, Field


class RevocationCarteRequest(BaseModel):
    # La révocation est définitive et le motif part dans la piste
    # d'audit : une chaîne vide n'y raconterait rien.
    motif: str = Field(min_length=10, max_length=200)


class EmissionCarteRequest(BaseModel):
    matricule_employe: str = Field(min_length=1, max_length=20)
    # L'UID et la clé diversifiée sont générés côté serveur (personnalisation
    # simulée) : les recevoir du client reviendrait à laisser l'appelant
    # choisir l'identité cryptographique de la carte qu'il émet lui-même.
    solde_initial: Decimal = Field(default=Decimal("0"), ge=0, max_digits=10, decimal_places=2)


class CarteParcOut(BaseModel):
    id_carte: int
    uid: str
    statut: str
    solde: Decimal
    date_expiration: date | None
    id_employe: int
    matricule: str
    nom: str
    prenom: str


class CarteOut(BaseModel):
    id_carte: int
    uid: str
    statut: str


class MonCompteOut(BaseModel):
    id_carte: int
    uid: str
    statut: str
    solde: float
    type_carte: str
    date_emission: date
    date_expiration: date | None
