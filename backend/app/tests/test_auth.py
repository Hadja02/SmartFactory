"""Test end-to-end du login : hash bcrypt réel, JWT réel, verrouillage de
compte après échecs répétés. Contre un vrai Postgres (DATABASE_URL) déjà
peuplé par db/seed.py (mot de passe dev : ChangeMoi123!)."""

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.security import creer_token_acces
from app.main import app
from db.connection import engine

client = TestClient(app)


def test_login_reussi():
    reponse = client.post("/auth/login", json={"matricule": "EMP001", "mot_de_passe": "ChangeMoi123!"})
    assert reponse.status_code == 200
    assert "access_token" in reponse.json()


def test_login_mauvais_mot_de_passe():
    reponse = client.post("/auth/login", json={"matricule": "EMP001", "mot_de_passe": "faux"})
    assert reponse.status_code == 401


def test_login_matricule_inconnu():
    reponse = client.post("/auth/login", json={"matricule": "INCONNU", "mot_de_passe": "x"})
    assert reponse.status_code == 401


def test_verrouillage_apres_echecs_repetes():
    for _ in range(5):
        client.post("/auth/login", json={"matricule": "EMP004", "mot_de_passe": "faux"})
    reponse = client.post("/auth/login", json={"matricule": "EMP004", "mot_de_passe": "ChangeMoi123!"})
    assert reponse.status_code == 423


def test_token_expire_rejete():
    # jwt_duree_minutes négative -> token déjà expiré au moment de sa création
    import app.core.config as config_module
    duree_normale = config_module.settings.jwt_duree_minutes
    config_module.settings.jwt_duree_minutes = -1
    try:
        with engine.connect() as conn:
            id_employe = conn.execute(
                text("SELECT id_employe FROM employe WHERE matricule = 'EMP001'")
            ).scalar_one()
        token_expire = creer_token_acces(id_employe, "employe")
    finally:
        config_module.settings.jwt_duree_minutes = duree_normale

    reponse = client.get("/cartes/moi", headers={"Authorization": f"Bearer {token_expire}"})
    assert reponse.status_code == 401


def test_employe_desactive_perd_l_acces_immediatement():
    # Chaque bloc `with engine.begin()` commit à sa sortie : nécessaire ici
    # car la requête HTTP passe par une connexion différente (get_db), qui
    # ne verrait pas un UPDATE non commité (isolation READ COMMITTED).
    with engine.connect() as conn:
        id_employe = conn.execute(
            text("SELECT id_employe FROM employe WHERE matricule = 'EMP001'")
        ).scalar_one()
    token = creer_token_acces(id_employe, "employe")

    assert client.get("/cartes/moi", headers={"Authorization": f"Bearer {token}"}).status_code == 200

    with engine.begin() as conn:
        conn.execute(text("UPDATE employe SET actif = FALSE WHERE id_employe = :id"), {"id": id_employe})

    try:
        reponse = client.get("/cartes/moi", headers={"Authorization": f"Bearer {token}"})
        assert reponse.status_code == 401
    finally:
        with engine.begin() as conn:
            conn.execute(text("UPDATE employe SET actif = TRUE WHERE id_employe = :id"), {"id": id_employe})
