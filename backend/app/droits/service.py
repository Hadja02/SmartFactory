from datetime import datetime

from sqlalchemy import text
from sqlalchemy.orm import Session


def a_droit_actif(db: Session, id_employe: int, id_zone: int) -> bool:
    """Un superviseur ne peut déléguer que les zones auxquelles il a
    lui-même un accès actif — sinon rien n'empêche un superviseur
    d'accorder l'accès à une zone niveau 5 (Salle serveurs) qu'il ne
    peut lui-même pas atteindre. admin_securite contourne ce contrôle
    (cf. droits/router.py)."""
    return db.execute(
        text("""
            SELECT EXISTS (
                SELECT 1 FROM droitacces
                WHERE id_employe = :id_employe AND id_zone = :id_zone
                  AND actif AND (date_fin IS NULL OR date_fin > now())
            )
        """),
        {"id_employe": id_employe, "id_zone": id_zone},
    ).scalar_one()


def lister_droits(db: Session, id_zone: int | None = None, actifs_seulement: bool = True) -> list[dict]:
    """Droits d'accès, avec le matricule du titulaire et le nom de la zone.

    Aucune route ne les listait : un droit accordé était invisible depuis
    l'API, donc invérifiable lors d'une revue d'habilitations.
    """
    conditions = []
    parametres: dict[str, object] = {}

    if actifs_seulement:
        conditions.append("d.actif AND (d.date_fin IS NULL OR d.date_fin > now())")
    if id_zone is not None:
        conditions.append("d.id_zone = :id_zone")
        parametres["id_zone"] = id_zone

    where = f"WHERE {' AND '.join(conditions)}" if conditions else ""

    rows = db.execute(
        text(f"""
            SELECT d.id_droit, d.id_employe, e.matricule, d.id_zone, z.nom_zone,
                   d.date_debut, d.date_fin, d.actif, d.accorde_par,
                   a.matricule AS matricule_accordant
            FROM droitacces d
            JOIN employe e ON e.id_employe = d.id_employe
            JOIN zoneacces z ON z.id_zone = d.id_zone
            LEFT JOIN employe a ON a.id_employe = d.accorde_par
            {where}
            ORDER BY d.id_droit DESC
        """),
        parametres,
    ).mappings().all()
    return [dict(r) for r in rows]


def get_droit(db: Session, id_droit: int) -> dict | None:
    row = db.execute(
        text("""
            SELECT id_droit, id_employe, id_zone, date_debut, date_fin, actif
            FROM droitacces WHERE id_droit = :id
        """),
        {"id": id_droit},
    ).mappings().first()
    return dict(row) if row else None


def revoquer_droit(db: Session, id_droit: int) -> None:
    """Retire un droit sans effacer la ligne : la trace de l'octroi doit
    survivre à sa reprise, sinon la revue d'habilitations perd l'histoire."""
    db.execute(
        text("UPDATE droitacces SET actif = FALSE WHERE id_droit = :id"),
        {"id": id_droit},
    )


def accorder_droit(db: Session, id_employe: int, id_zone: int, accorde_par: int, date_fin: datetime | None) -> dict:
    """S'appuie sur idx_droitacces_actif_unique (déjà testée dans
    test_contraintes.py) pour empêcher un doublon de droit actif —
    lève IntegrityError si un droit actif existe déjà pour ce couple
    employé/zone, à charge du routeur de mapper ça en 409.

    Désactive d'abord les droits expirés mais encore actif=TRUE : rien
    ne les désactive automatiquement (l'index partiel ne peut pas
    utiliser now(), pas IMMUTABLE), donc sans ce nettoyage à l'écriture
    un droit temporaire expiré depuis longtemps bloque indéfiniment tout
    renouvellement sur le même employé/zone via idx_droitacces_actif_unique.
    Trouvé en revue indépendante (database-reviewer)."""
    db.execute(
        text("""
            UPDATE droitacces SET actif = FALSE
            WHERE id_employe = :id_employe AND id_zone = :id_zone
              AND actif AND date_fin IS NOT NULL AND date_fin <= now()
        """),
        {"id_employe": id_employe, "id_zone": id_zone},
    )
    row = db.execute(
        text("""
            INSERT INTO droitacces (id_employe, id_zone, accorde_par, date_fin)
            VALUES (:id_employe, :id_zone, :accorde_par, :date_fin)
            RETURNING id_droit, id_employe, id_zone, date_debut, date_fin, actif
        """),
        {"id_employe": id_employe, "id_zone": id_zone, "accorde_par": accorde_par, "date_fin": date_fin},
    ).mappings().first()
    return dict(row)
