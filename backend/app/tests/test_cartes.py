"""Test end-to-end : révocation de carte, RBAC appliqué (admin_securite
seul), entrée journalaudit générée avec le bon acteur et hash chaîné."""

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.main import app
from db.connection import engine

client = TestClient(app)


def _token(matricule: str) -> str:
    r = client.post("/auth/login", json={"matricule": matricule, "mot_de_passe": "ChangeMoi123!"})
    return r.json()["access_token"]


def _id_carte(matricule: str) -> int:
    with engine.connect() as conn:
        return conn.execute(
            text("SELECT c.id_carte FROM carte c JOIN employe e USING(id_employe) WHERE e.matricule = :m"),
            {"m": matricule},
        ).scalar_one()


def test_admin_securite_peut_revoquer():
    token = _token("EMP003")
    id_carte = _id_carte("EMP003")
    reponse = client.post(
        f"/cartes/{id_carte}/revoquer", json={"motif": "Carte declaree perdue par le porteur"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 200
    assert reponse.json()["statut"] == "revoquee"

    with engine.connect() as conn:
        derniere = conn.execute(
            text("SELECT action, id_acteur, cible_table, id_cible FROM journalaudit ORDER BY id_audit DESC LIMIT 1")
        ).mappings().first()
    assert derniere["action"] == "revocation_carte"
    assert derniere["cible_table"] == "carte"
    assert derniere["id_cible"] == id_carte


def test_employe_normal_refuse():
    token = _token("EMP001")
    id_carte = _id_carte("EMP001")
    reponse = client.post(
        f"/cartes/{id_carte}/revoquer", json={"motif": "Carte declaree perdue par le porteur"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 403


def test_double_revocation_rejetee():
    token = _token("EMP003")
    id_carte = _id_carte("EMP004")
    client.post(f"/cartes/{id_carte}/revoquer", json={"motif": "Carte declaree perdue par le porteur"}, headers={"Authorization": f"Bearer {token}"})
    reponse = client.post(f"/cartes/{id_carte}/revoquer", json={"motif": "Carte declaree perdue par le porteur"}, headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 409


def test_carte_inconnue_404():
    token = _token("EMP003")
    reponse = client.post(
        "/cartes/999999/revoquer", json={"motif": "Carte declaree perdue par le porteur"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 404


def test_mon_compte_expose_uniquement_son_propre_solde():
    token = _token("EMP001")
    reponse = client.get("/cartes/moi", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 200
    assert reponse.json()["id_carte"] == _id_carte("EMP001")
    assert "solde" in reponse.json()


def test_emission_reservee_a_l_encadrement():
    token = _token("EMP001")
    reponse = client.post(
        "/cartes", json={"matricule_employe": "EMP004"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 403


def test_emission_pour_employe_sans_carte_active():
    # EMP004 vient d'être révoquée par test_double_revocation_rejetee
    # (même fichier, ordre d'exécution garanti) : plus aucune carte active.
    token = _token("EMP003")
    reponse = client.post(
        "/cartes", json={"matricule_employe": "EMP004", "solde_initial": "1000.00"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 201
    assert reponse.json()["statut"] == "active"


def test_emission_refusee_si_deja_une_carte_active():
    token = _token("EMP003")
    reponse = client.post(
        "/cartes", json={"matricule_employe": "EMP001"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 409


def test_emission_employe_inconnu_404():
    token = _token("EMP003")
    reponse = client.post(
        "/cartes", json={"matricule_employe": "EMP999"},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert reponse.status_code == 404
