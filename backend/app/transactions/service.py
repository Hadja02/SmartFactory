from decimal import Decimal

from sqlalchemy import text
from sqlalchemy.orm import Session


def lister_transactions_globales(db: Session, limite: int = 200) -> list[dict]:
    """Vue encadrement : mouvements de toutes les cartes, avec le
    porteur — même besoin que lister_presence_globale, même raison :
    aucune route ne couvrait le suivi monétique d'ensemble."""
    rows = db.execute(
        text("""
            SELECT t.id_transaction, t.type_transaction, t.montant, t.solde_apres,
                   t.terminal_id, t.statut, t.created_at,
                   c.id_carte, c.uid, e.id_employe, e.matricule, e.nom, e.prenom
            FROM transaction t
            JOIN carte c ON c.id_carte = t.id_carte
            JOIN employe e ON e.id_employe = c.id_employe
            ORDER BY t.created_at DESC
            LIMIT :limite
        """),
        {"limite": limite},
    ).mappings().all()
    return [dict(r) for r in rows]


def lister_transactions_carte(db: Session, id_carte: int, limite: int = 50) -> list[dict]:
    rows = db.execute(
        text("""
            SELECT id_transaction, type_transaction, montant, solde_apres, terminal_id, statut, created_at
            FROM transaction
            WHERE id_carte = :id_carte
            ORDER BY created_at DESC
            LIMIT :limite
        """),
        {"id_carte": id_carte, "limite": limite},
    ).mappings().all()
    return [dict(r) for r in rows]


def inserer_transaction(
    db: Session, id_carte: int, type_transaction: str, montant: Decimal,
    terminal_id: str, reference_idempotence: str,
) -> dict:
    """Laisse le trigger appliquer_transaction_sur_solde() calculer
    solde_apres et vérifier statut/expiration carte, employe.actif,
    solde suffisant — toutes exceptions Postgres, propagées telles
    quelles au routeur (pas de pré-validation dupliquée côté app)."""
    row = db.execute(
        text("""
            INSERT INTO transaction (id_carte, type_transaction, montant, terminal_id, reference_idempotence)
            VALUES (:id_carte, :type_transaction, :montant, :terminal_id, :reference_idempotence)
            RETURNING id_transaction, solde_apres, statut, created_at
        """),
        {
            "id_carte": id_carte, "type_transaction": type_transaction, "montant": montant,
            "terminal_id": terminal_id, "reference_idempotence": reference_idempotence,
        },
    ).mappings().first()
    return dict(row)
