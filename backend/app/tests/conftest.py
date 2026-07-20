"""Outillage partagé des tests d'intégration.

Ces tests parlent à une vraie base peuplée par `db/seed.py` : ils
vérifient l'API *et* les déclencheurs Postgres qui portent l'essentiel
des règles métier. Les tests de logique pure (`test_limitation.py`,
`test_defis.py`) n'en dépendent pas et tournent sans base.
"""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.config import settings
from app.main import app
from db.connection import engine
from securite.anti_clonage import deriver_cle_carte, repondre_defi

client = TestClient(app)

MOT_DE_PASSE_DEV = "ChangeMoi123!"
CLE_API_DEV = "TerminalSecret123!"

CLE_MAITRE = (
    bytes.fromhex(settings.anti_clonage_cle_maitre_hex)
    if settings.anti_clonage_cle_maitre_hex
    else b"\x00" * 32
)


@pytest.fixture(autouse=True)
def _limiteurs_vierges():
    """Remet les compteurs à zéro entre les tests.

    Sans cela, la suite finit par se limiter elle-même : dix connexions
    par minute suffisent vite quand chaque test s'authentifie.
    """
    from app.acces.router import _limiteur_defi
    from app.auth.router import _limiteur_login

    _limiteur_login.reinitialiser()
    _limiteur_defi.reinitialiser()
    yield


def token(matricule: str) -> str:
    reponse = client.post(
        "/auth/login", json={"matricule": matricule, "mot_de_passe": MOT_DE_PASSE_DEV}
    )
    return reponse.json()["access_token"]


def entetes_jwt(matricule: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token(matricule)}"}


def entetes_terminal(id_terminal: str, cle: str = CLE_API_DEV) -> dict[str, str]:
    """Identifiants du terminal, désormais transmis en en-têtes plutôt
    que dans le corps JSON."""
    return {"X-Terminal-Id": id_terminal, "X-Terminal-Cle": cle}


def uid_carte(matricule: str) -> str:
    # WHERE statut = 'active' : carte↔employé est 1-N historique (révocation
    # + réémission, cf. schema.sql), pas 1-1. Sans ce filtre, un employé
    # ayant déjà eu une carte révoquée puis réémise casse ce helper avec
    # MultipleResultsFound — trouvé en ajoutant le test d'émission.
    with engine.connect() as conn:
        return conn.execute(
            text("""
                SELECT c.uid FROM carte c JOIN employe e USING(id_employe)
                WHERE e.matricule = :m AND c.statut = 'active'
            """),
            {"m": matricule},
        ).scalar_one()


def reponse_defi(id_terminal: str, uid: str, cle_maitre: bytes = CLE_MAITRE) -> str:
    """Joue le rôle de la carte : demande un défi et y répond.

    `cle_maitre` permet de simuler un clone — une carte qui a copié
    l'UID mais ignore le secret dérive une mauvaise clé.
    """
    defi_hex = client.post(
        "/acces/defi",
        json={"uid_carte": uid},
        headers=entetes_terminal(id_terminal),
    ).json()["defi"]
    return repondre_defi(deriver_cle_carte(cle_maitre, uid), bytes.fromhex(defi_hex)).hex()
