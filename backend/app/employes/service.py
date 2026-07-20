from sqlalchemy import text
from sqlalchemy.orm import Session


def lister_employes(db: Session, inclure_inactifs: bool = False) -> list[dict]:
    clause = "" if inclure_inactifs else "WHERE actif"
    rows = db.execute(
        text(f"""
            SELECT id_employe, matricule, nom, prenom, email, poste, departement,
                   role, date_embauche, actif
            FROM employe {clause}
            ORDER BY nom, prenom
        """)
    ).mappings().all()
    return [dict(r) for r in rows]
