"""PKI Ed25519 : signature/vérification. Sert à ancrer le journal
d'audit (journalaudit_checkpoint) avec une preuve qu'un DBA ne peut
pas forger sans la clé privée de l'admin sécurité.

Ed25519 plutôt que RSA : recommandation par défaut 2026 (FIPS 186-5
l'inclut), clés/signatures plus courtes, pas de choix de padding à
sécuriser (RSA-PSS était correct mais Ed25519 supprime la classe
d'erreur "mauvais padding")."""

import hashlib

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey


def generer_paire_cles() -> tuple[bytes, bytes]:
    """Retourne (cle_privee_pem, cle_publique_pem)."""
    cle = Ed25519PrivateKey.generate()
    priv = cle.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),  # le chiffrement au repos est géré par chiffrement.py
    )
    pub = cle.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    return priv, pub


def signer(message: bytes, cle_privee_pem: bytes) -> bytes:
    cle: Ed25519PrivateKey = serialization.load_pem_private_key(cle_privee_pem, password=None)
    return cle.sign(message)


def verifier(message: bytes, signature: bytes, cle_publique_pem: bytes) -> bool:
    cle: Ed25519PublicKey = serialization.load_pem_public_key(cle_publique_pem)
    try:
        cle.verify(signature, message)
        return True
    except InvalidSignature:
        return False


def empreinte_cle_publique(cle_publique_pem: bytes) -> str:
    """SHA256 hex (64 char) — identifie quelle clé a signé, pour la rotation."""
    return hashlib.sha256(cle_publique_pem).hexdigest()


def demo() -> None:
    priv, pub = generer_paire_cles()
    msg = b"hash_courant_a_ancrer"
    sig = signer(msg, priv)
    assert verifier(msg, sig, pub)
    assert not verifier(b"message_falsifie", sig, pub)
    assert len(empreinte_cle_publique(pub)) == 64
    print("pki OK")


if __name__ == "__main__":
    demo()
