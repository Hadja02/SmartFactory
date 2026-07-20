from sqlalchemy import text
from sqlalchemy.orm import Session


def lister_zones(db: Session) -> list[dict]:
    rows = db.execute(
        text("""
            SELECT id_zone, nom_zone, niveau_securite, description
            FROM zoneacces ORDER BY niveau_securite, nom_zone
        """)
    ).mappings().all()
    return [dict(r) for r in rows]
