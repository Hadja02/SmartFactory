from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, Field

# Le montant était un `float` face à une colonne NUMERIC(10,2) : 0.001
# passait le contrôle « strictement positif » puis s'arrondissait à 0,00
# en base, et rien ne bornait le haut. `Decimal` supprime l'écart de
# représentation, les contraintes reprennent celles de la colonne.
MontantArgent = Annotated[Decimal, Field(gt=0, max_digits=10, decimal_places=2)]

# Clé de rejeu produite par le terminal. Bornée et restreinte : elle est
# UNIQUE en base, donc un appelant qui la choisit librement peut aussi
# condamner une référence future.
ReferenceIdempotence = Annotated[
    str, Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
]


class PaiementRequest(BaseModel):
    """Débit d'une carte présentée à un terminal de paiement.

    Ne porte plus de `type_transaction` : cette route ne fait que
    débiter. Les mouvements créditeurs — qui laissaient n'importe quel
    porteur d'une clé de terminal créditer la carte de son choix — ont
    leur propre route et exigent un compte d'encadrement.
    """

    uid_carte: str = Field(min_length=4, max_length=64)
    montant: MontantArgent
    reference_idempotence: ReferenceIdempotence
    # Preuve anti-clonage, obtenue via POST /acces/defi. Le badgeage
    # l'exigeait, pas le paiement : une carte clonée ne pouvait pas
    # ouvrir une porte, mais pouvait vider un porte-monnaie.
    reponse_defi: str = Field(min_length=64, max_length=64, pattern=r"^[0-9a-fA-F]+$")


class RechargementRequest(BaseModel):
    """Crédit d'une carte, à l'initiative d'un membre de l'encadrement."""

    uid_carte: str = Field(min_length=4, max_length=64)
    type_transaction: Literal["rechargement", "remboursement"]
    montant: MontantArgent
    reference_idempotence: ReferenceIdempotence
    motif: str = Field(min_length=3, max_length=200)


class TransactionOut(BaseModel):
    id_transaction: int
    solde_apres: Decimal
    statut: str
    created_at: datetime


class HistoriqueTransactionOut(BaseModel):
    id_transaction: int
    type_transaction: str
    montant: Decimal
    solde_apres: Decimal
    terminal_id: str
    statut: str
    created_at: datetime


class TransactionDetailleeOut(HistoriqueTransactionOut):
    """Vue encadrement : le mouvement et son porteur."""

    id_carte: int
    uid: str
    id_employe: int
    matricule: str
    nom: str
    prenom: str
