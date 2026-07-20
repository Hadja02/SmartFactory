"""Peuple la base avec des données de test : employés, cartes, zones, droits,
transactions, badgeages, alertes IA, et le genesis du journal d'audit (hash
chaining). Rejouable sur une base vide uniquement (pas d'upsert)."""

from datetime import datetime, timedelta, timezone

import bcrypt
from sqlalchemy import text

from connection import engine
from hash_chain import GENESIS_HASH, calculer_hash

MOT_DE_PASSE_DEV = "ChangeMoi123!"  # tous les comptes de seed, dev uniquement
CLE_API_DEV = "TerminalSecret123!"  # tous les terminaux de seed, dev uniquement


def inserer_audit(conn, hash_precedent, id_acteur, type_acteur, action, cible_table, id_cible):
    hash_courant = calculer_hash(id_acteur, type_acteur, action, cible_table, id_cible, None, None, hash_precedent)
    conn.execute(
        text("""
            INSERT INTO journalaudit
                (id_acteur, type_acteur, action, cible_table, id_cible, hash_precedent, hash_courant)
            VALUES (:id_acteur, :type_acteur, :action, :cible_table, :id_cible, :hash_precedent, :hash_courant)
        """),
        {
            "id_acteur": id_acteur,
            "type_acteur": type_acteur,
            "action": action,
            "cible_table": cible_table,
            "id_cible": id_cible,
            "hash_precedent": hash_precedent,
            "hash_courant": hash_courant,
        },
    )
    return hash_courant


def main() -> None:
    with engine.begin() as conn:
        # ---------------------------------------------------------- EMPLOYE
        employes_src = [
            {"matricule": "EMP001", "nom": "Diop", "prenom": "Awa",
             "email": "awa.diop@smartfactory.sn", "poste": "Opératrice ligne 2",
             "departement": "Production", "role": "employe"},
            {"matricule": "EMP002", "nom": "Ndiaye", "prenom": "Moussa",
             "email": "moussa.ndiaye@smartfactory.sn", "poste": "Chef d'équipe",
             "departement": "Production", "role": "superviseur"},
            {"matricule": "EMP003", "nom": "Fall", "prenom": "Khady",
             "email": "khady.fall@smartfactory.sn", "poste": "Responsable sûreté",
             "departement": "Sécurité", "role": "admin_securite"},
            {"matricule": "EMP004", "nom": "Sow", "prenom": "Ibrahima",
             "email": "ibrahima.sow@smartfactory.sn", "poste": "Technicien maintenance",
             "departement": "Maintenance", "role": "employe"},
        ]
        emp: dict[str, int] = {}
        for e in employes_src:
            id_employe = conn.execute(
                text("""
                    INSERT INTO employe (matricule, nom, prenom, email, poste, departement, role)
                    VALUES (:matricule, :nom, :prenom, :email, :poste, :departement, :role)
                    RETURNING id_employe
                """),
                e,
            ).scalar_one()
            emp[e["matricule"]] = id_employe

            mot_de_passe_hash = bcrypt.hashpw(MOT_DE_PASSE_DEV.encode(), bcrypt.gensalt()).decode()
            conn.execute(
                text("INSERT INTO identifiant (id_employe, mot_de_passe_hash) VALUES (:id, :hash)"),
                {"id": id_employe, "hash": mot_de_passe_hash},
            )

        # ------------------------------------------------------------ CARTE
        cartes_src = [
            {"uid": "04A1B2C3D4", "matricule": "EMP001", "solde": 5000},
            {"uid": "04A1B2C3D5", "matricule": "EMP002", "solde": 8000},
            {"uid": "04A1B2C3D6", "matricule": "EMP003", "solde": 3000},
            {"uid": "04A1B2C3D7", "matricule": "EMP004", "solde": 0},
        ]
        carte: dict[str, int] = {}  # clé = matricule employé
        for c in cartes_src:
            id_carte = conn.execute(
                text("""
                    INSERT INTO carte (uid, id_employe, solde, statut)
                    VALUES (:uid, :id_employe, :solde, 'active')
                    RETURNING id_carte
                """),
                {"uid": c["uid"], "id_employe": emp[c["matricule"]], "solde": c["solde"]},
            ).scalar_one()
            carte[c["matricule"]] = id_carte

        # -------------------------------------------------------- ZONEACCES
        zones_src = [
            {"nom_zone": "Atelier production", "niveau_securite": 2,
             "description": "Zone de production principale"},
            {"nom_zone": "Cantine", "niveau_securite": 1, "description": "Restaurant du personnel"},
            {"nom_zone": "Salle serveurs", "niveau_securite": 5,
             "description": "Datacenter usine, accès restreint"},
            {"nom_zone": "Quai de chargement", "niveau_securite": 3, "description": "Zone logistique"},
        ]
        zone: dict[str, int] = {}
        for z in zones_src:
            id_zone = conn.execute(
                text("""
                    INSERT INTO zoneacces (nom_zone, niveau_securite, description)
                    VALUES (:nom_zone, :niveau_securite, :description)
                    RETURNING id_zone
                """),
                z,
            ).scalar_one()
            zone[z["nom_zone"]] = id_zone

        # ---------------------------------------------------------- TERMINAL
        terminaux_src = [
            {"id_terminal": "RFID-ATELIER-01", "type_terminal": "lecteur_rfid", "nom_zone": "Atelier production"},
            {"id_terminal": "RFID-SERVEURS-01", "type_terminal": "lecteur_rfid", "nom_zone": "Salle serveurs"},
            {"id_terminal": "TPE-CANTINE-01", "type_terminal": "terminal_paiement", "nom_zone": "Cantine"},
            {"id_terminal": "BORNE-RH-01", "type_terminal": "terminal_paiement", "nom_zone": None},
        ]
        cle_api_hash = bcrypt.hashpw(CLE_API_DEV.encode(), bcrypt.gensalt()).decode()
        for t in terminaux_src:
            conn.execute(
                text("""
                    INSERT INTO terminal (id_terminal, type_terminal, id_zone, cle_api_hash)
                    VALUES (:id_terminal, :type_terminal, :id_zone, :cle_api_hash)
                """),
                {
                    "id_terminal": t["id_terminal"],
                    "type_terminal": t["type_terminal"],
                    "id_zone": zone[t["nom_zone"]] if t["nom_zone"] else None,
                    "cle_api_hash": cle_api_hash,
                },
            )

        # ------------------------------------------------------- DROITACCES
        droits_src = [
            ("EMP001", "Atelier production", None),
            ("EMP001", "Cantine", None),
            ("EMP002", "Atelier production", None),
            ("EMP002", "Cantine", None),
            ("EMP002", "Quai de chargement", None),
            ("EMP003", "Salle serveurs", None),
            ("EMP003", "Atelier production", None),
            ("EMP003", "Cantine", None),
            ("EMP003", "Quai de chargement", None),
            ("EMP004", "Atelier production", "EMP002"),  # accès temporaire accordé par le superviseur
        ]
        for matricule_emp, nom_zone, matricule_accordant in droits_src:
            conn.execute(
                text("""
                    INSERT INTO droitacces (id_employe, id_zone, accorde_par)
                    VALUES (:id_employe, :id_zone, :accorde_par)
                """),
                {
                    "id_employe": emp[matricule_emp],
                    "id_zone": zone[nom_zone],
                    "accorde_par": emp[matricule_accordant] if matricule_accordant else None,
                },
            )

        # ------------------------------------------------------- TRANSACTION
        # Le trigger appliquer_transaction_sur_solde() calcule solde_apres
        # et met à jour carte.solde — on ne les fournit pas ici.
        transactions_src = [
            {"matricule": "EMP001", "type_transaction": "paiement", "montant": 1500,
             "terminal_id": "TPE-CANTINE-01", "reference_idempotence": "SEED-TX-0001"},
            {"matricule": "EMP001", "type_transaction": "rechargement", "montant": 3000,
             "terminal_id": "BORNE-RH-01", "reference_idempotence": "SEED-TX-0002"},
            {"matricule": "EMP002", "type_transaction": "paiement", "montant": 1200,
             "terminal_id": "TPE-CANTINE-01", "reference_idempotence": "SEED-TX-0003"},
            {"matricule": "EMP001", "type_transaction": "paiement", "montant": 2500,
             "terminal_id": "TPE-CANTINE-01", "reference_idempotence": "SEED-TX-0004"},
            # anomalie volontaire (dernière ligne) : gros paiement juste après un rechargement
        ]
        id_transactions = []
        for t in transactions_src:
            id_transaction = conn.execute(
                text("""
                    INSERT INTO transaction (id_carte, type_transaction, montant, terminal_id, reference_idempotence)
                    VALUES (:id_carte, :type_transaction, :montant, :terminal_id, :reference_idempotence)
                    RETURNING id_transaction
                """),
                {
                    "id_carte": carte[t["matricule"]],
                    "type_transaction": t["type_transaction"],
                    "montant": t["montant"],
                    "terminal_id": t["terminal_id"],
                    "reference_idempotence": t["reference_idempotence"],
                },
            ).scalar_one()
            id_transactions.append(id_transaction)
        id_transaction_suspecte = id_transactions[-1]

        # ------------------------------------------------------ ACCESJOURNAL
        # Hier (pas "aujourd'hui à 2h17") : sinon, si la campagne de tests
        # tourne avant 2h17 UTC, cet horodatage tombe dans le FUTUR par
        # rapport aux accès insérés en direct par les tests, et fausse le
        # tri chronologique (le badgeage suspect ressort comme le plus
        # récent alors qu'il ne l'est pas) — trouvé via un test qui échouait
        # de façon intermittente selon l'heure d'exécution.
        heure_anormale = (datetime.now(timezone.utc) - timedelta(days=1)).replace(
            hour=2, minute=17, second=0, microsecond=0
        )
        acces_src = [
            {"matricule": "EMP001", "nom_zone": "Atelier production", "sens": "entree",
             "terminal_id": "RFID-ATELIER-01", "resultat": "autorise",
             "motif_refus": None, "horodatage": None},
            {"matricule": "EMP003", "nom_zone": "Salle serveurs", "sens": "entree",
             "terminal_id": "RFID-SERVEURS-01", "resultat": "refuse",
             "motif_refus": "hors_horaires_habituels", "horodatage": heure_anormale},
        ]
        id_acces_suspect = None
        for a in acces_src:
            id_acces = conn.execute(
                text("""
                    INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat, motif_refus, horodatage)
                    VALUES (:id_carte, :id_zone, :terminal_id, :sens, :resultat, :motif_refus,
                            COALESCE(:horodatage, now()))
                    RETURNING id_acces
                """),
                {
                    "id_carte": carte[a["matricule"]],
                    "id_zone": zone[a["nom_zone"]],
                    "terminal_id": a["terminal_id"],
                    "sens": a["sens"],
                    "resultat": a["resultat"],
                    "motif_refus": a["motif_refus"],
                    "horodatage": a["horodatage"],
                },
            ).scalar_one()
            if a["resultat"] == "refuse":
                id_acces_suspect = id_acces

        # --------------------------------------------------------- ALERTEIA
        # Une par source (transaction OU accesjournal), jamais les deux (CHECK num_nonnulls).
        id_alerte_paiement = conn.execute(
            text("""
                INSERT INTO alerteia (type_alerte, id_transaction, score_anomalie, gravite, statut, details)
                VALUES ('anomalie_paiement', :id_transaction, :score, 'moyenne', 'nouvelle', :details)
                RETURNING id_alerte
            """),
            {
                "id_transaction": id_transaction_suspecte,
                "score": -0.62,
                "details": '{"motif": "paiement peu apres rechargement, montant hors profil habituel"}',
            },
        ).scalar_one()

        id_alerte_acces = conn.execute(
            text("""
                INSERT INTO alerteia (type_alerte, id_accesjournal, score_anomalie, gravite, statut, details)
                VALUES ('anomalie_acces', :id_accesjournal, :score, 'haute', 'nouvelle', :details)
                RETURNING id_alerte
            """),
            {
                "id_accesjournal": id_acces_suspect,
                "score": -0.81,
                "details": '{"motif": "badgeage zone critique hors horaires habituels"}',
            },
        ).scalar_one()

        # ------------------------------------------------------ JOURNALAUDIT
        h = inserer_audit(conn, GENESIS_HASH, None, "systeme_ia", "genesis_journal", None, None)
        h = inserer_audit(conn, h, emp["EMP003"], "admin_securite", "consultation_alerte",
                           "alerteia", id_alerte_paiement)
        h = inserer_audit(conn, h, None, "systeme_ia", "detection_anomalie",
                           "accesjournal", id_acces_suspect)
        h = inserer_audit(conn, h, emp["EMP003"], "admin_securite", "consultation_alerte",
                           "alerteia", id_alerte_acces)

    print("Seed terminé : 4 employés, 4 cartes, 4 zones, 10 droits, "
          "4 transactions, 2 badgeages, 2 alertes IA, 4 entrées d'audit.")


if __name__ == "__main__":
    main()
