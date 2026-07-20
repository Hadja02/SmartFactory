"""Test end-to-end lecture du journal d'audit + vérification de la
chaîne de hash (le vrai test de la promesse d'inviolabilité)."""

from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def _token(matricule: str) -> str:
    r = client.post("/auth/login", json={"matricule": matricule, "mot_de_passe": "ChangeMoi123!"})
    return r.json()["access_token"]


def test_admin_securite_liste_audit():
    token = _token("EMP003")
    reponse = client.get("/audit", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 4  # 4 entrées de seed.py


def test_employe_normal_refuse_audit():
    token = _token("EMP001")
    reponse = client.get("/audit", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 403


def test_chaine_integre_apres_seed():
    token = _token("EMP003")
    reponse = client.get("/audit/verifier-integrite", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 200
    assert reponse.json()["integre"] is True
    assert reponse.json()["premiere_anomalie_id_audit"] is None


def test_chaine_integre_apres_actions_api():
    # Provoque de nouvelles entrées d'audit via l'API (révocation) avant de revérifier
    token = _token("EMP003")
    id_carte = client.get("/cartes/moi", headers={
        "Authorization": f"Bearer {_token('EMP004')}"
    }).json()["id_carte"]
    client.post(f"/cartes/{id_carte}/revoquer", json={"motif": "test"}, headers={"Authorization": f"Bearer {token}"})

    reponse = client.get("/audit/verifier-integrite", headers={"Authorization": f"Bearer {token}"})
    assert reponse.json()["integre"] is True
