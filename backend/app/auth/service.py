"""Accès SQL pour l'authentification (employés + terminaux). Requêtes
paramétrées explicites (pas d'ORM) : le schéma SQL reste la seule
source de vérité sur la structure des tables."""

from sqlalchemy import text
from sqlalchemy.orm import Session


def get_employe_avec_identifiant(db: Session, matricule: str) -> dict | None:
    row = db.execute(
        text("""
            SELECT e.id_employe, e.matricule, e.nom, e.prenom, e.role, e.actif,
                   i.mot_de_passe_hash, i.tentatives_echouees, i.verrouille_jusqu_a
            FROM employe e
            JOIN identifiant i ON i.id_employe = e.id_employe
            WHERE e.matricule = :matricule
        """),
        {"matricule": matricule},
    ).mappings().first()
    return dict(row) if row else None


def enregistrer_connexion_reussie(db: Session, id_employe: int) -> None:
    # Le commit reste au router (comme cartes/acces/transactions/alertes/
    # droits) : un service ne décide pas seul quand une transaction se
    # termine, sinon on ne peut plus grouper plusieurs opérations dans
    # la même transaction atomique depuis le routeur appelant.
    db.execute(
        text("""
            UPDATE identifiant
            SET tentatives_echouees = 0, verrouille_jusqu_a = NULL, derniere_connexion = now()
            WHERE id_employe = :id_employe
        """),
        {"id_employe": id_employe},
    )


def enregistrer_echec_connexion(db: Session, id_employe: int, max_tentatives: int, duree_verrouillage_min: int) -> None:
    db.execute(
        text("""
            UPDATE identifiant
            SET tentatives_echouees = tentatives_echouees + 1,
                verrouille_jusqu_a = CASE
                    WHEN tentatives_echouees + 1 >= :max_tentatives
                    THEN now() + make_interval(mins => :duree_verrouillage_min)
                    ELSE verrouille_jusqu_a
                END
            WHERE id_employe = :id_employe
        """),
        {"id_employe": id_employe, "max_tentatives": max_tentatives, "duree_verrouillage_min": duree_verrouillage_min},
    )


def get_id_employe_par_matricule(db: Session, matricule: str) -> int | None:
    return db.execute(
        text("SELECT id_employe FROM employe WHERE matricule = :matricule AND actif"),
        {"matricule": matricule},
    ).scalar_one_or_none()


def get_terminal(db: Session, id_terminal: str) -> dict | None:
    """Remonte aussi le type et la zone du terminal : ces deux colonnes
    existaient en base sans jamais être lues, si bien qu'une clé de
    lecteur de porte pouvait encaisser un paiement et qu'un terminal
    d'atelier pouvait journaliser un passage en salle serveurs."""
    row = db.execute(
        text("""
            SELECT id_terminal, cle_api_hash, statut, type_terminal, id_zone
            FROM terminal WHERE id_terminal = :id
        """),
        {"id": id_terminal},
    ).mappings().first()
    return dict(row) if row else None
