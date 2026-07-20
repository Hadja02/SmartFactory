from sqlalchemy import text
from sqlalchemy.orm import Session

_COLONNES = """id_alerte, type_alerte, id_transaction, id_accesjournal, score_anomalie,
               gravite, statut, created_at, resolved_at"""


def lister_alertes(db: Session, statut: str | None = None) -> list[dict]:
    if statut:
        rows = db.execute(
            text(f"SELECT {_COLONNES} FROM alerteia WHERE statut = :statut ORDER BY created_at DESC"),
            {"statut": statut},
        ).mappings().all()
    else:
        rows = db.execute(
            text(f"SELECT {_COLONNES} FROM alerteia ORDER BY created_at DESC")
        ).mappings().all()
    return [dict(r) for r in rows]


def get_alerte(db: Session, id_alerte: int) -> dict | None:
    row = db.execute(
        text(f"SELECT {_COLONNES} FROM alerteia WHERE id_alerte = :id"), {"id": id_alerte}
    ).mappings().first()
    return dict(row) if row else None


def mettre_a_jour_statut(db: Session, id_alerte: int, statut: str, id_admin: int) -> None:
    db.execute(
        text("""
            UPDATE alerteia
            SET statut = :statut,
                traite_par = :id_admin,
                resolved_at = CASE WHEN :statut IN ('traitee', 'faux_positif') THEN now() ELSE resolved_at END
            WHERE id_alerte = :id
        """),
        {"statut": statut, "id_admin": id_admin, "id": id_alerte},
    )
