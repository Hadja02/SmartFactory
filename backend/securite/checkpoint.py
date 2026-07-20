"""Ancrage externe du journal d'audit : signe le dernier hash_courant
de journalaudit avec la clé privée de l'admin sécurité et l'écrit dans
journalaudit_checkpoint. Rejouer la chaîne entre deux checkpoints signés
détecte toute falsification, y compris par un propriétaire de la table
(le trou reconnu dans schema.sql que ce module ferme enfin).

Params explicites (pas d'import de app/) : la dépendance va de app/ vers
securite/, jamais l'inverse."""

from pathlib import Path

from sqlalchemy import text
from sqlalchemy.orm import Session

from securite.chiffrement import dechiffrer
from securite.pki import empreinte_cle_publique, signer


def _charger_cle_privee(chemin_chiffre: str, passphrase: str) -> bytes:
    return dechiffrer(Path(chemin_chiffre).read_bytes(), passphrase)


def creer_checkpoint(db: Session, chemin_cle_privee: str, chemin_cle_publique: str, passphrase: str) -> dict:
    derniere = db.execute(
        text("SELECT id_audit, hash_courant FROM journalaudit ORDER BY id_audit DESC LIMIT 1")
    ).mappings().first()
    if derniere is None:
        raise ValueError("journalaudit vide : rien à ancrer")

    cle_privee = _charger_cle_privee(chemin_cle_privee, passphrase)
    cle_publique = Path(chemin_cle_publique).read_bytes()

    signature = signer(derniere["hash_courant"].encode(), cle_privee)
    empreinte = empreinte_cle_publique(cle_publique)

    row = db.execute(
        text("""
            INSERT INTO journalaudit_checkpoint
                (id_audit_couvert, hash_courant_couvert, signature_pki, empreinte_cle_publique)
            VALUES (:id_audit, :hash, :signature, :empreinte)
            RETURNING id_checkpoint, id_audit_couvert, hash_courant_couvert, empreinte_cle_publique, horodatage
        """),
        {
            "id_audit": derniere["id_audit"],
            "hash": derniere["hash_courant"],
            "signature": signature.hex(),
            "empreinte": empreinte,
        },
    ).mappings().first()
    return dict(row)
