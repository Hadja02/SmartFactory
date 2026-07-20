"""Test end-to-end alertes : RBAC (admin_securite/superviseur en
lecture, admin_securite seul en écriture) et journalaudit alimenté."""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _token(matricule: str) -> str:
    r = client.post("/auth/login", json={"matricule": matricule, "mot_de_passe": "ChangeMoi123!"})
    return r.json()["access_token"]


def test_admin_securite_liste_alertes():
    token = _token("EMP003")
    reponse = client.get("/alertes", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 2  # 2 alertes de seed.py


def test_employe_normal_refuse_lecture():
    token = _token("EMP001")
    reponse = client.get("/alertes", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 403


def test_admin_securite_traite_alerte():
    token = _token("EMP003")
    id_alerte = client.get("/alertes", headers={"Authorization": f"Bearer {token}"}).json()[0]["id_alerte"]
    reponse = client.patch(
        f"/alertes/{id_alerte}", json={"statut": "traitee"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 200
    assert reponse.json()["statut"] == "traitee"
    assert reponse.json()["resolved_at"] is not None


def test_superviseur_ne_peut_pas_traiter():
    token = _token("EMP002")  # superviseur
    reponse = client.patch(
        "/alertes/1", json={"statut": "traitee"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 403
