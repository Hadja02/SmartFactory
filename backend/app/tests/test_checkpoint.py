"""Test bout-en-bout de l'ancrage PKI du journal d'audit : génère une
paire de clés éphémère, l'injecte dans settings, crée un checkpoint via
l'API et vérifie que la signature stockée est valide sous la clé publique."""

from fastapi.testclient import TestClient
from sqlalchemy import text

from app.core.config import settings
from app.main import app
from db.connection import engine
from securite import chiffrement, pki

client = TestClient(app)


def _token(matricule: str) -> str:
    r = client.post("/auth/login", json={"matricule": matricule, "mot_de_passe": "ChangeMoi123!"})
    return r.json()["access_token"]


def _preparer_cles(tmp_path) -> bytes:
    """Génère des clés éphémères, pointe settings dessus, retourne la clé publique PEM."""
    passphrase = "test-pki-passphrase"
    priv, pub = pki.generer_paire_cles()
    priv_path = tmp_path / "prive.pem.enc"
    pub_path = tmp_path / "public.pem"
    priv_path.write_bytes(chiffrement.chiffrer(priv, passphrase))
    pub_path.write_bytes(pub)

    settings.pki_cle_privee_path = str(priv_path)
    settings.pki_cle_publique_path = str(pub_path)
    settings.pki_passphrase = passphrase
    return pub


def _recuperer_signature(id_checkpoint: int) -> bytes:
    with engine.connect() as conn:
        hex_sig = conn.execute(
            text("SELECT signature_pki FROM journalaudit_checkpoint WHERE id_checkpoint = :id"),
            {"id": id_checkpoint},
        ).scalar_one()
    return bytes.fromhex(hex_sig)


def test_checkpoint_signe_le_dernier_hash(tmp_path):
    pub = _preparer_cles(tmp_path)
    token = _token("EMP003")

    reponse = client.post("/audit/checkpoint", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 200
    corps = reponse.json()

    signature = _recuperer_signature(corps["id_checkpoint"])
    assert pki.verifier(corps["hash_courant_couvert"].encode(), signature, pub)


def test_checkpoint_refuse_aux_non_admin(tmp_path):
    _preparer_cles(tmp_path)
    token = _token("EMP001")
    reponse = client.post("/audit/checkpoint", headers={"Authorization": f"Bearer {token}"})
    assert reponse.status_code == 403
