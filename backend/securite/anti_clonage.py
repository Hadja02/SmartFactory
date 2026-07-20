"""Anti-clonage par défi-réponse HMAC (simulation Digital Twin).

Modélise l'authentification mutuelle d'une MIFARE DESFire sans vraie
puce : une clé maître (en HSM/SAM côté terminal, jamais en base) dérive
une clé diversifiée par carte à partir de son UID. Un clone qui ne
connaît pas la clé maître ne peut pas répondre au défi, même s'il copie
l'UID. C'est exactement pourquoi carte.reference_cle_diversifiee ne
stocke qu'un pointeur, jamais le secret (cf. schema.sql).

ponytail: HMAC-SHA256 modélise la diversification ; une vraie DESFire
fait de l'AES-CMAC côté chip. Le protocole (défi/réponse) est identique,
seule la primitive change — remplaçable si un vrai lecteur est branché.
"""

import hashlib
import hmac
import os


def deriver_cle_carte(cle_maitre: bytes, uid: str) -> bytes:
    """Clé diversifiée = HMAC(cle_maitre, uid). Déterministe : le
    terminal la recalcule à la volée, elle n'est stockée nulle part."""
    return hmac.new(cle_maitre, uid.encode(), hashlib.sha256).digest()


def generer_defi() -> bytes:
    return os.urandom(16)


def repondre_defi(cle_carte: bytes, defi: bytes) -> bytes:
    """Ce que ferait la carte : prouve qu'elle détient la clé diversifiée."""
    return hmac.new(cle_carte, defi, hashlib.sha256).digest()


def verifier_reponse(cle_maitre: bytes, uid: str, defi: bytes, reponse: bytes) -> bool:
    attendue = repondre_defi(deriver_cle_carte(cle_maitre, uid), defi)
    return hmac.compare_digest(attendue, reponse)  # constant-time


def demo() -> None:
    cle_maitre = os.urandom(32)
    uid = "04A1B2C3D4"

    # carte légitime : connaît sa clé diversifiée
    cle_carte = deriver_cle_carte(cle_maitre, uid)
    defi = generer_defi()
    assert verifier_reponse(cle_maitre, uid, defi, repondre_defi(cle_carte, defi))

    # clone : copie l'UID mais pas la clé maître -> mauvaise clé diversifiée
    clone = deriver_cle_carte(os.urandom(32), uid)
    assert not verifier_reponse(cle_maitre, uid, defi, repondre_defi(clone, defi))
    print("anti_clonage OK")


if __name__ == "__main__":
    demo()
