from sqlalchemy import text
from sqlalchemy.orm import Session

_COLONNES = "id_presence, heure_entree, heure_sortie, date_jour"


def badger_presence(db: Session, id_employe: int) -> dict:
    """Toggle : ferme la session ouverte si elle existe, sinon en ouvre
    une. idx_presence_session_ouverte garantit qu'il n'y en a jamais
    deux en base, mais sans verrou le SELECT-puis-write ci-dessous est
    un TOCTOU : deux POST /badger simultanés lisent tous les deux
    ouverte=None puis tentent tous les deux un INSERT, le second
    plante en IntegrityError non catchée (500) au lieu d'un comportement
    cohérent. Même pattern déjà corrigé ailleurs (anti-passback
    accesjournal, hash chain journalaudit) — pas porté ici avant
    l'audit. pg_advisory_xact_lock scopé employé sérialise ses propres
    doubles-clics sans bloquer les autres employés."""
    db.execute(text("SELECT pg_advisory_xact_lock(hashtext('presence:' || :e))"), {"e": id_employe})

    ouverte = db.execute(
        text("SELECT id_presence FROM presence WHERE id_employe = :e AND heure_sortie IS NULL"),
        {"e": id_employe},
    ).scalar_one_or_none()

    if ouverte:
        row = db.execute(
            text(f"UPDATE presence SET heure_sortie = now() WHERE id_presence = :id RETURNING {_COLONNES}"),
            {"id": ouverte},
        ).mappings().first()
    else:
        row = db.execute(
            text(f"INSERT INTO presence (id_employe, heure_entree) VALUES (:e, now()) RETURNING {_COLONNES}"),
            {"e": id_employe},
        ).mappings().first()
    return dict(row)


def lister_presence_globale(db: Session, date_jour: str | None = None, limite: int = 200) -> list[dict]:
    """Vue encadrement : pointages de tout le personnel, avec l'identité
    du pointeur — un id_employe nu n'est d'aucune aide à un chef d'équipe."""
    clause = "WHERE p.date_jour = :d" if date_jour else ""
    parametres: dict = {"l": limite}
    if date_jour:
        parametres["d"] = date_jour
    rows = db.execute(
        text(f"""
            SELECT p.id_presence, p.heure_entree, p.heure_sortie, p.date_jour,
                   e.id_employe, e.matricule, e.nom, e.prenom, e.departement
            FROM presence p JOIN employe e ON e.id_employe = p.id_employe
            {clause}
            ORDER BY p.heure_entree DESC LIMIT :l
        """),
        parametres,
    ).mappings().all()
    return [dict(r) for r in rows]


def lister_presence(db: Session, id_employe: int, limite: int = 50) -> list[dict]:
    rows = db.execute(
        text(f"SELECT {_COLONNES} FROM presence WHERE id_employe = :e ORDER BY heure_entree DESC LIMIT :l"),
        {"e": id_employe, "l": limite},
    ).mappings().all()
    return [dict(r) for r in rows]
