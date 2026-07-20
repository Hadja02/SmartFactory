"""Vérifie que les contraintes de sécurité/intégrité du schéma sont bien
appliquées par Postgres, pas seulement déclarées dans le SQL. Tout tourne
dans une transaction annulée à la fin : aucune donnée n'est conservée,
rejouable sans dépendre de seed.py.

Nécessite le rôle propriétaire (pas smart_factory_app) : on veut tester
le trigger d'immutabilité lui-même, indépendamment du REVOKE qui bloque
déjà smart_factory_app en amont.

Usage : DATABASE_URL=postgresql+psycopg2://smart_factory_owner:...@host/db python test_contraintes.py
"""

import sys

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from connection import engine

echecs: list[str] = []


def verifier(nom: str, conn, sql: str, params: dict | None = None) -> None:
    """Exécute sql dans un savepoint ; doit lever une erreur Postgres.
    Le test échoue si l'opération censée être rejetée réussit."""
    sp = conn.begin_nested()
    try:
        conn.execute(text(sql), params or {})
        sp.rollback()
        echecs.append(nom)
        print(f"ECHEC  {nom} — aucune erreur levée, la contrainte n'a pas joué")
    except DBAPIError as exc:
        sp.rollback()
        print(f"OK     {nom} — rejeté ({type(exc.orig).__name__})")


def main() -> None:
    with engine.begin() as conn:
        racine = conn.begin_nested()

        id_employe = conn.execute(text(
            "INSERT INTO employe (matricule, nom, prenom, email) "
            "VALUES ('TEST001', 'Test', 'Contrainte', 'test.contrainte@smartfactory.sn') "
            "RETURNING id_employe"
        )).scalar_one()

        id_carte = conn.execute(text(
            "INSERT INTO carte (uid, id_employe, solde, statut) "
            "VALUES ('TESTUID01', :e, 0, 'active') RETURNING id_carte"
        ), {"e": id_employe}).scalar_one()

        id_zone = conn.execute(text(
            "INSERT INTO zoneacces (nom_zone, niveau_securite) "
            "VALUES ('TEST_ZONE', 1) RETURNING id_zone"
        )).scalar_one()

        conn.execute(text(
            "INSERT INTO terminal (id_terminal, type_terminal, id_zone, cle_api_hash) "
            "VALUES ('TEST', 'lecteur_rfid', :z, 'hash-non-verifie-dans-ce-test')"
        ), {"z": id_zone})

        conn.execute(text(
            "INSERT INTO droitacces (id_employe, id_zone) VALUES (:e, :z)"
        ), {"e": id_employe, "z": id_zone})

        id_zone_sans_droit = conn.execute(text(
            "INSERT INTO zoneacces (nom_zone, niveau_securite) "
            "VALUES ('TEST_ZONE_SANS_DROIT', 1) RETURNING id_zone"
        )).scalar_one()
        conn.execute(text(
            "INSERT INTO terminal (id_terminal, type_terminal, id_zone, cle_api_hash) "
            "VALUES ('TEST2', 'lecteur_rfid', :z, 'hash-non-verifie-dans-ce-test')"
        ), {"z": id_zone_sans_droit})

        id_acces = conn.execute(text(
            "INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat) "
            "VALUES (:c, :z, 'TEST', 'entree', 'autorise') RETURNING id_acces"
        ), {"c": id_carte, "z": id_zone}).scalar_one()

        id_transaction = conn.execute(text(
            "INSERT INTO transaction (id_carte, type_transaction, montant, terminal_id, reference_idempotence) "
            "VALUES (:c, 'rechargement', 10, 'TEST', 'TEST-IDEMP-0001') RETURNING id_transaction"
        ), {"c": id_carte}).scalar_one()

        id_audit = conn.execute(text(
            "INSERT INTO journalaudit (type_acteur, action, hash_precedent, hash_courant) "
            "VALUES ('systeme_ia', 'test', repeat('0', 64), repeat('1', 64)) "
            "RETURNING id_audit"
        )).scalar_one()

        conn.execute(text(
            "INSERT INTO presence (id_employe, heure_entree) VALUES (:e, now())"
        ), {"e": id_employe})

        verifier("solde insuffisant sur paiement rejeté", conn,
            "INSERT INTO transaction (id_carte, type_transaction, montant, terminal_id) "
            "VALUES (:c, 'paiement', 999999, 'TEST')", {"c": id_carte})

        verifier("2e carte active pour le même employé rejetée", conn,
            "INSERT INTO carte (uid, id_employe, statut) VALUES ('TESTUID02', :e, 'active')",
            {"e": id_employe})

        verifier("alerteia avec transaction+accesjournal simultanés rejetée", conn,
            "INSERT INTO alerteia (type_alerte, id_transaction, id_accesjournal, gravite) "
            "VALUES ('test', :t, :a, 'faible')", {"t": id_transaction, "a": id_acces})

        verifier("alerteia sans aucune source rejetée", conn,
            "INSERT INTO alerteia (type_alerte, gravite) VALUES ('test', 'faible')")

        verifier("UPDATE sur journalaudit rejeté", conn,
            "UPDATE journalaudit SET action = 'hack' WHERE id_audit = :i", {"i": id_audit})

        verifier("DELETE sur journalaudit rejeté", conn,
            "DELETE FROM journalaudit WHERE id_audit = :i", {"i": id_audit})

        verifier("checkpoint avec hash falsifié rejeté", conn,
            "INSERT INTO journalaudit_checkpoint "
            "(id_audit_couvert, hash_courant_couvert, signature_pki, empreinte_cle_publique) "
            "VALUES (:i, repeat('9', 64), 'sig-factice', repeat('a', 64))", {"i": id_audit})

        verifier("2e session PRESENCE ouverte simultanément rejetée", conn,
            "INSERT INTO presence (id_employe, heure_entree) VALUES (:e, now())",
            {"e": id_employe})

        verifier("transaction avec reference_idempotence dupliquée rejetée", conn,
            "INSERT INTO transaction (id_carte, type_transaction, montant, terminal_id, reference_idempotence) "
            "VALUES (:c, 'rechargement', 5, 'TEST', 'TEST-IDEMP-0001')", {"c": id_carte})

        verifier("terminal_id non enregistré rejeté", conn,
            "INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat) "
            "VALUES (:c, :z, 'TERMINAL_INCONNU', 'entree', 'autorise')",
            {"c": id_carte, "z": id_zone})

        resultat_sans_droit = conn.execute(text(
            "INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat) "
            "VALUES (:c, :z, 'TEST2', 'entree', 'autorise') RETURNING resultat"
        ), {"c": id_carte, "z": id_zone_sans_droit}).scalar_one()
        if resultat_sans_droit != "refuse":
            echecs.append("badgeage sans droitacces non rejeté")
            print("ECHEC  badgeage sans droitacces non rejeté")
        else:
            print("OK     badgeage sans droitacces rejeté (resultat forcé à 'refuse')")

        id_2e_entree = conn.execute(text(
            "INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat) "
            "VALUES (:c, :z, 'TEST', 'entree', 'autorise') RETURNING resultat"
        ), {"c": id_carte, "z": id_zone}).scalar_one()
        if id_2e_entree != "refuse":
            echecs.append("anti-passback : 2e entrée consécutive non rejetée")
            print("ECHEC  anti-passback : 2e entrée consécutive non rejetée")
        else:
            print("OK     anti-passback : 2e entrée consécutive rejetée (resultat forcé à 'refuse')")

        conn.execute(text("UPDATE carte SET statut = 'revoquee' WHERE id_carte = :c"), {"c": id_carte})

        verifier("transaction sur carte révoquée (vol/perte) rejetée", conn,
            "INSERT INTO transaction (id_carte, type_transaction, montant, terminal_id, reference_idempotence) "
            "VALUES (:c, 'rechargement', 5, 'TEST', 'TEST-IDEMP-CARTE-REVOQUEE')", {"c": id_carte})

        resultat_carte_revoquee = conn.execute(text(
            "INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat) "
            "VALUES (:c, :z, 'TEST', 'entree', 'autorise') RETURNING resultat"
        ), {"c": id_carte, "z": id_zone}).scalar_one()
        if resultat_carte_revoquee != "refuse":
            echecs.append("badgeage sur carte révoquée (vol/perte) non rejeté")
            print("ECHEC  badgeage sur carte révoquée (vol/perte) non rejeté")
        else:
            print("OK     badgeage sur carte révoquée (vol/perte) rejeté (resultat forcé à 'refuse')")

        racine.rollback()  # annule tout, y compris les fixtures TEST001/TESTUID01/TEST_ZONE

    if echecs:
        print(f"\n{len(echecs)} contrainte(s) non appliquée(s) par Postgres :")
        for nom in echecs:
            print(f"  - {nom}")
        sys.exit(1)

    print("\nToutes les contraintes de sécurité/intégrité sont appliquées par Postgres.")


if __name__ == "__main__":
    main()
