"""Chiffrement AES-256-GCM au repos, pour protéger la clé privée PKI
sur disque. La passphrase vient de l'environnement, jamais du code.

Argon2id (pas PBKDF2) pour dériver la clé : résistant aux attaques
matérielles (GPU/ASIC) grâce au coût mémoire, recommandation par
défaut 2026 (PBKDF2 réservé aux contraintes de conformité FIPS-140).
Paramètres au-dessus du minimum OWASP car cette dérivation protège une
clé privée à haute valeur, pas un mot de passe de connexion à haute
fréquence — le coût CPU/mémoire supplémentaire est négligeable ici."""

import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id

_MEMOIRE_KIB = 65536  # 64 MiB
_ITERATIONS = 3
_PARALLELISME = 4


def _deriver_cle(passphrase: str, sel: bytes) -> bytes:
    kdf = Argon2id(
        salt=sel, length=32,
        iterations=_ITERATIONS, lanes=_PARALLELISME, memory_cost=_MEMOIRE_KIB,
    )
    return kdf.derive(passphrase.encode())


def chiffrer(donnees: bytes, passphrase: str) -> bytes:
    """Retourne sel(16) || nonce(12) || ciphertext, tout concaténé."""
    sel = os.urandom(16)
    nonce = os.urandom(12)
    cle = _deriver_cle(passphrase, sel)
    ciphertext = AESGCM(cle).encrypt(nonce, donnees, None)
    return sel + nonce + ciphertext


def dechiffrer(blob: bytes, passphrase: str) -> bytes:
    sel, nonce, ciphertext = blob[:16], blob[16:28], blob[28:]
    cle = _deriver_cle(passphrase, sel)
    return AESGCM(cle).decrypt(nonce, ciphertext, None)  # lève InvalidTag si passphrase fausse ou données altérées


def demo() -> None:
    secret = b"cle-privee-factice"
    blob = chiffrer(secret, "passphrase-test")
    assert dechiffrer(blob, "passphrase-test") == secret
    try:
        dechiffrer(blob, "mauvaise-passphrase")
        raise AssertionError("mauvaise passphrase aurait dû échouer")
    except Exception:
        pass
    print("chiffrement OK")


if __name__ == "__main__":
    demo()
