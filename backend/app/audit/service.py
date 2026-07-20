"""Insertion dans journalaudit avec verrou anti-fourche : deux
transactions concurrentes qui liraient le même hash_courant "dernier"
avant d'insérer casseraient la chaîne (deux entrées avec le même
hash_precedent, une fourche indétectable par la simple UNIQUE sur
hash_courant). pg_advisory_xact_lock sérialise le temps de la
transaction, relâché automatiquement au commit/rollback.

Transversal (pas un domaine métier) : utilisé par cartes, alertes, et
tout futur domaine qui doit tracer une action sensible."""

import json

from sqlalchemy import text
from sqlalchemy.orm import Session

from db.hash_chain import GENESIS_HASH, calculer_hash

_CLE_VERROU_CHAINE = "journalaudit_chain"


def _canonicaliser(donnees: dict | None) -> str | None:
    """sort_keys=True : jsonb Postgres réordonne les clés en stockage
    (contrairement à json qui préserve le texte exact) — sans forme
    canonique appliquée à l'insertion ET à la relecture, le hash
    recalculé par verifier_integrite_chaine() casserait sur du vent
    (réordonnancement jsonb), pas sur une vraie falsification."""
    return json.dumps(donnees, sort_keys=True) if donnees is not None else None


def lister_entrees_audit(db: Session, limite: int = 100, cible_table: str | None = None) -> list[dict]:
    colonnes = """id_audit, id_acteur, type_acteur, action, cible_table, id_cible,
                  donnees_avant, donnees_apres, hash_precedent, hash_courant, horodatage"""
    if cible_table:
        rows = db.execute(
            text(f"SELECT {colonnes} FROM journalaudit WHERE cible_table = :t ORDER BY id_audit DESC LIMIT :l"),
            {"t": cible_table, "l": limite},
        ).mappings().all()
    else:
        rows = db.execute(
            text(f"SELECT {colonnes} FROM journalaudit ORDER BY id_audit DESC LIMIT :l"), {"l": limite}
        ).mappings().all()
    return [dict(r) for r in rows]


def verifier_integrite_chaine(db: Session) -> dict:
    """Rejoue toute la chaîne de hash depuis le genesis et recalcule
    chaque hash_courant, donnees_avant/apres inclus. C'est le seul vrai
    test de la promesse d'inviolabilité du hash chaining — sans ce
    endpoint, la chaîne existe mais personne ne peut jamais vérifier
    qu'elle est intacte."""
    rows = db.execute(
        text("""
            SELECT id_audit, id_acteur, type_acteur, action, cible_table, id_cible,
                   donnees_avant, donnees_apres, hash_precedent, hash_courant
            FROM journalaudit ORDER BY id_audit ASC
        """)
    ).mappings().all()

    hash_attendu = GENESIS_HASH
    for row in rows:
        if row["hash_precedent"] != hash_attendu:
            return {"integre": False, "premiere_anomalie_id_audit": row["id_audit"]}
        hash_calcule = calculer_hash(
            row["id_acteur"], row["type_acteur"], row["action"], row["cible_table"], row["id_cible"],
            _canonicaliser(row["donnees_avant"]), _canonicaliser(row["donnees_apres"]),
            row["hash_precedent"],
        )
        if hash_calcule != row["hash_courant"]:
            return {"integre": False, "premiere_anomalie_id_audit": row["id_audit"]}
        hash_attendu = row["hash_courant"]

    return {"integre": True, "premiere_anomalie_id_audit": None}


def inserer_entree_audit(
    db: Session,
    id_acteur: int | None,
    type_acteur: str,
    action: str,
    cible_table: str | None = None,
    id_cible: int | None = None,
    donnees_avant: dict | None = None,
    donnees_apres: dict | None = None,
) -> None:
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext(:cle))"), {"cle": _CLE_VERROU_CHAINE})

    hash_precedent = db.execute(
        text("SELECT hash_courant FROM journalaudit ORDER BY id_audit DESC LIMIT 1")
    ).scalar_one_or_none() or GENESIS_HASH

    donnees_avant_json = _canonicaliser(donnees_avant)
    donnees_apres_json = _canonicaliser(donnees_apres)

    hash_courant = calculer_hash(
        id_acteur, type_acteur, action, cible_table, id_cible,
        donnees_avant_json, donnees_apres_json, hash_precedent,
    )

    db.execute(
        text("""
            INSERT INTO journalaudit
                (id_acteur, type_acteur, action, cible_table, id_cible,
                 donnees_avant, donnees_apres, hash_precedent, hash_courant)
            VALUES (:id_acteur, :type_acteur, :action, :cible_table, :id_cible,
                    CAST(:donnees_avant AS JSONB), CAST(:donnees_apres AS JSONB),
                    :hash_precedent, :hash_courant)
        """),
        {
            "id_acteur": id_acteur,
            "type_acteur": type_acteur,
            "action": action,
            "cible_table": cible_table,
            "id_cible": id_cible,
            "donnees_avant": donnees_avant_json,
            "donnees_apres": donnees_apres_json,
            "hash_precedent": hash_precedent,
            "hash_courant": hash_courant,
        },
    )
