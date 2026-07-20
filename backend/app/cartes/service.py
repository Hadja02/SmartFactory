from datetime import date
from decimal import Decimal

from sqlalchemy import text
from sqlalchemy.orm import Session


def emettre_carte(
    db: Session, id_employe: int, uid: str, reference_cle_diversifiee: str,
    solde_initial: Decimal, date_expiration: date,
) -> dict:
    """Enregistre une carte fraîchement personnalisée (UID + clé générés
    par l'appelant, cf. router). idx_carte_une_active_par_employe (index
    unique partiel) fait respecter la règle « une seule carte active par
    employé » — laisse remonter l'IntegrityError plutôt que de la
    vérifier ici, la contrainte DB reste la seule source de vérité."""
    row = db.execute(
        text("""
            INSERT INTO carte (uid, id_employe, solde, statut, reference_cle_diversifiee, date_expiration)
            VALUES (:uid, :id_employe, :solde, 'active', :reference_cle, :date_expiration)
            RETURNING id_carte, uid, statut
        """),
        {
            "uid": uid, "id_employe": id_employe, "solde": solde_initial,
            "reference_cle": reference_cle_diversifiee, "date_expiration": date_expiration,
        },
    ).mappings().first()
    return dict(row)


def get_id_carte_par_uid(db: Session, uid: str) -> int | None:
    return db.execute(
        text("SELECT id_carte FROM carte WHERE uid = :uid"), {"uid": uid}
    ).scalar_one_or_none()


def get_carte_active_avec_porteur(db: Session, uid: str) -> dict | None:
    """Carte active et employé qui la porte, à partir de l'UID lu.

    Le pointage se déduit de la carte présentée, pas d'un jeton : c'est
    la présence physique du badge qui fait foi.
    """
    row = db.execute(
        text("""
            SELECT c.id_carte, c.uid, c.statut, c.id_employe
            FROM carte c
            JOIN employe e ON e.id_employe = c.id_employe
            WHERE c.uid = :uid AND c.statut = 'active' AND e.actif
        """),
        {"uid": uid},
    ).mappings().first()
    return dict(row) if row else None


def lister_cartes(db: Session, statut: str | None = None) -> list[dict]:
    """Parc de cartes. Aucune route ne le listait : révoquer une carte
    supposait d'en connaître l'identifiant par un autre moyen."""
    conditions = "WHERE c.statut = :statut" if statut else ""
    rows = db.execute(
        text(f"""
            SELECT c.id_carte, c.uid, c.statut, c.solde, c.date_expiration,
                   c.id_employe, e.matricule, e.nom, e.prenom
            FROM carte c
            JOIN employe e ON e.id_employe = c.id_employe
            {conditions}
            ORDER BY c.id_carte
        """),
        {"statut": statut} if statut else {},
    ).mappings().all()
    return [dict(r) for r in rows]


def get_carte_active_par_employe(db: Session, id_employe: int) -> dict | None:
    row = db.execute(
        text("""
            SELECT id_carte, uid, statut, solde, type_carte, date_emission, date_expiration
            FROM carte WHERE id_employe = :id AND statut = 'active'
        """),
        {"id": id_employe},
    ).mappings().first()
    return dict(row) if row else None


def get_carte(db: Session, id_carte: int) -> dict | None:
    row = db.execute(
        text("SELECT id_carte, uid, statut, id_employe FROM carte WHERE id_carte = :id"),
        {"id": id_carte},
    ).mappings().first()
    return dict(row) if row else None


def revoquer_carte(db: Session, id_carte: int) -> None:
    db.execute(text("UPDATE carte SET statut = 'revoquee' WHERE id_carte = :id"), {"id": id_carte})
