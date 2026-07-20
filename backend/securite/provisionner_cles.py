"""Génère la paire de clés PKI d'ancrage d'audit (one-shot).
Privée chiffrée au repos avec PKI_PASSPHRASE, publique en clair.

Usage : PKI_PASSPHRASE=... python -m securite.provisionner_cles
"""

import os
from pathlib import Path

from securite.chiffrement import chiffrer
from securite.pki import generer_paire_cles

_ARTIFACTS = Path(__file__).parent / "artifacts"


def main() -> None:
    passphrase = os.environ.get("PKI_PASSPHRASE")
    if not passphrase:
        raise SystemExit("PKI_PASSPHRASE requise dans l'environnement")

    _ARTIFACTS.mkdir(exist_ok=True)
    priv_path = _ARTIFACTS / "audit_prive.pem.enc"
    pub_path = _ARTIFACTS / "audit_public.pem"
    if priv_path.exists():
        raise SystemExit(f"{priv_path} existe déjà — supprime-le manuellement pour régénérer")

    priv, pub = generer_paire_cles()
    priv_path.write_bytes(chiffrer(priv, passphrase))
    priv_path.chmod(0o600)
    pub_path.write_bytes(pub)
    print(f"Clés générées : {priv_path} (chiffrée), {pub_path}")


if __name__ == "__main__":
    main()
