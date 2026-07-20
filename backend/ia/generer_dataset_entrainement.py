"""Génère un dataset volumineux et réaliste de badgeages et transactions
synthétiques, avec anomalies étiquetées, pour l'entraînement du futur
modèle Isolation Forest (backend/ia/).

Écrit directement dans transaction/accesjournal (pas de CSV à part) pour
que le futur moteur IA entraîne et score depuis le même chemin de lecture
qu'en production. Les employés/cartes créés sont préfixés SYN- pour rester
séparés du narratif de démo de db/seed.py.

Prérequis : db/seed.py déjà exécuté (zones et terminaux de référence).
Rejouable uniquement sur base sans données SYN- déjà présentes (pas
d'upsert, même convention que seed.py).
"""

import json
import random
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

import bcrypt
from sqlalchemy import text

from db.connection import engine

random.seed(42)  # reproductibilité du dataset entre deux runs

NB_EMPLOYES = 25
NB_JOURS_CALENDAIRES = 90
TAUX_ANOMALIE_ACCES = 0.03
TAUX_ANOMALIE_PAIEMENT = 0.03
PROBABILITE_PRESENCE = 0.90
PROBABILITE_PAIEMENT_JOUR = 0.40
INTERVALLE_RECHARGEMENT_JOURS = (10, 16)

PRENOMS = [
    "Awa", "Moussa", "Khady", "Ibrahima", "Fatou", "Cheikh", "Aissatou", "Modou",
    "Mariama", "Ousmane", "Rokhaya", "Abdoulaye", "Bineta", "Mamadou", "Sokhna",
    "Alioune", "Ndeye", "Babacar", "Coumba", "Serigne", "Aminata", "Lamine",
    "Fatima", "Elhadji", "Adama",
]
NOMS = [
    "Diop", "Ndiaye", "Fall", "Sow", "Ba", "Gueye", "Diallo", "Sarr", "Cisse", "Niang",
    "Mbaye", "Faye", "Kane", "Thiam", "Sy", "Diagne", "Wade", "Ndour", "Camara",
    "Toure", "Diouf", "Seck", "Gaye", "Dieng", "Sane",
]

ZONE_TRAVAIL_PONDEREE = [("Atelier production", 0.7), ("Quai de chargement", 0.3)]


def choisir_zone_travail() -> str:
    r = random.random()
    cumul = 0.0
    for nom_zone, poids in ZONE_TRAVAIL_PONDEREE:
        cumul += poids
        if r <= cumul:
            return nom_zone
    return ZONE_TRAVAIL_PONDEREE[-1][0]


def minute_du_jour(mu_minutes: float, sigma_minutes: float, borne_min: int, borne_max: int) -> int:
    minute = round(random.gauss(mu_minutes, sigma_minutes))
    return max(borne_min, min(borne_max, minute))


def horodatage(jour: date, minute_depuis_minuit: int) -> datetime:
    return datetime.combine(jour, time(0, 0), tzinfo=timezone.utc) + timedelta(minutes=minute_depuis_minuit)


def recuperer_referentiel(conn) -> tuple[dict[str, int], dict[str, str]]:
    zones: dict[str, int] = {}
    for nom in ("Atelier production", "Quai de chargement", "Salle serveurs"):
        id_zone = conn.execute(text("SELECT id_zone FROM zoneacces WHERE nom_zone = :n"), {"n": nom}).scalar()
        if id_zone is None:
            raise RuntimeError(f"zone '{nom}' introuvable — lancer db/seed.py d'abord")
        zones[nom] = id_zone

    for terminal_id in ("TPE-CANTINE-01", "BORNE-RH-01"):
        existe = conn.execute(text("SELECT 1 FROM terminal WHERE id_terminal = :t"), {"t": terminal_id}).scalar()
        if not existe:
            raise RuntimeError(f"terminal '{terminal_id}' introuvable — lancer db/seed.py d'abord")

    # Quai de chargement n'a pas de lecteur RFID dans le seed de démo (aucun
    # badgeage n'y était scénarisé) — nécessaire ici pour les accès de travail.
    cle_api_hash = bcrypt.hashpw(b"SyntheticTerminalSecret", bcrypt.gensalt()).decode()
    conn.execute(
        text("""
            INSERT INTO terminal (id_terminal, type_terminal, id_zone, cle_api_hash)
            VALUES ('RFID-QUAI-01', 'lecteur_rfid', :id_zone, :hash)
            ON CONFLICT (id_terminal) DO NOTHING
        """),
        {"id_zone": zones["Quai de chargement"], "hash": cle_api_hash},
    )

    terminaux_zone = {
        "Atelier production": "RFID-ATELIER-01",
        "Quai de chargement": "RFID-QUAI-01",
        "Salle serveurs": "RFID-SERVEURS-01",
    }
    return zones, terminaux_zone


def creer_employes_et_cartes(conn, n: int) -> list[dict]:
    employes = []
    for i in range(1, n + 1):
        matricule = f"SYN-EMP-{i:04d}"
        id_employe = conn.execute(
            text("""
                INSERT INTO employe (matricule, nom, prenom, email, poste, departement, role)
                VALUES (:matricule, :nom, :prenom, :email, 'Operateur', 'Production', 'employe')
                RETURNING id_employe
            """),
            {
                "matricule": matricule,
                "nom": random.choice(NOMS),
                "prenom": random.choice(PRENOMS),
                "email": f"{matricule.lower()}@smartfactory.sn",
            },
        ).scalar_one()

        solde_initial = round(random.uniform(3000, 8000), 2)
        id_carte = conn.execute(
            text("""
                INSERT INTO carte (uid, id_employe, solde, statut)
                VALUES (:uid, :id_employe, :solde, 'active')
                RETURNING id_carte
            """),
            {"uid": f"SYN-CARD-{i:06d}", "id_employe": id_employe, "solde": solde_initial},
        ).scalar_one()

        employes.append({
            "id_employe": id_employe,
            "id_carte": id_carte,
            "zone_travail": choisir_zone_travail(),
            "solde_simule": solde_initial,
            "prochain_rechargement": random.randint(*INTERVALLE_RECHARGEMENT_JOURS),
        })
    return employes


def accorder_droits(conn, employes: list[dict], zones: dict[str, int]) -> None:
    for e in employes:
        conn.execute(
            text("INSERT INTO droitacces (id_employe, id_zone) VALUES (:id_employe, :id_zone)"),
            {"id_employe": e["id_employe"], "id_zone": zones[e["zone_travail"]]},
        )


def generer_evenements(
    employes: list[dict], zones: dict[str, int], terminaux_zone: dict[str, str],
    jour_debut: date, nb_jours: int,
) -> list[tuple[datetime, str, dict]]:
    """Construit la liste d'événements (accès + transactions) triée
    chronologiquement à la fin : l'anti-passback (trigger DB) et le solde
    simulé exigent un ordre d'insertion fidèle à l'horodatage, pas
    l'ordre de génération par employé."""
    evenements: list[tuple[datetime, str, dict]] = []
    compteur_transaction = 0

    for offset in range(nb_jours):
        jour = jour_debut + timedelta(days=offset)
        if jour.weekday() >= 5:
            continue

        for e in employes:
            if random.random() > PROBABILITE_PRESENCE:
                continue

            anomalie_horaire = random.random() < TAUX_ANOMALIE_ACCES
            anomalie_zone_interdite = (not anomalie_horaire) and random.random() < TAUX_ANOMALIE_ACCES
            id_zone_travail = zones[e["zone_travail"]]
            terminal_travail = terminaux_zone[e["zone_travail"]]

            if anomalie_horaire:
                # Fenêtre 1h-4h volontairement disjointe des plages normales
                # (6h-11h / 15h-21h) : l'anomalie doit rester un vrai outlier
                # statistique sur la feature "heure", pas un chevauchement.
                minute_entree = minute_du_jour(2 * 60 + 30, 45, 60, 4 * 60)
                minute_sortie = minute_entree + random.randint(60, 150)
                evenements.append((horodatage(jour, minute_entree), "acces", {
                    "id_carte": e["id_carte"], "id_zone": id_zone_travail,
                    "terminal_id": terminal_travail, "sens": "entree",
                    "label": "horaire_inhabituel",
                }))
                evenements.append((horodatage(jour, minute_sortie), "acces", {
                    "id_carte": e["id_carte"], "id_zone": id_zone_travail,
                    "terminal_id": terminal_travail, "sens": "sortie",
                    # même visite nocturne que l'entrée ci-dessus : sans ce
                    # label, un modèle qui la détecte correctement (heure
                    # tout aussi atypique) était compté à tort en faux positif.
                    "label": "horaire_inhabituel",
                }))
            else:
                minute_entree = minute_du_jour(8 * 60, 25, 6 * 60, 11 * 60)
                minute_sortie = minute_du_jour(17 * 60 + 30, 30, 15 * 60, 21 * 60)
                evenements.append((horodatage(jour, minute_entree), "acces", {
                    "id_carte": e["id_carte"], "id_zone": id_zone_travail,
                    "terminal_id": terminal_travail, "sens": "entree",
                    "label": None,
                }))
                evenements.append((horodatage(jour, minute_sortie), "acces", {
                    "id_carte": e["id_carte"], "id_zone": id_zone_travail,
                    "terminal_id": terminal_travail, "sens": "sortie",
                    "label": None,
                }))

            if anomalie_zone_interdite:
                # resultat='autorise' est l'intention envoyée par le terminal ;
                # le trigger verifier_autorisation_acces() la corrige lui-même
                # en 'refuse' faute de droitacces — pas besoin de le forcer ici.
                minute_tentative = minute_du_jour(11 * 60, 90, 6 * 60, 20 * 60)
                evenements.append((horodatage(jour, minute_tentative), "acces", {
                    "id_carte": e["id_carte"], "id_zone": zones["Salle serveurs"],
                    "terminal_id": terminaux_zone["Salle serveurs"], "sens": "entree",
                    "label": "zone_interdite",
                }))

            if e["prochain_rechargement"] <= 0:
                montant = round(max(1000, random.gauss(6000, 1500)), 2)
                compteur_transaction += 1
                evenements.append((horodatage(jour, minute_du_jour(9 * 60, 60, 7 * 60, 18 * 60)), "transaction", {
                    "id_carte": e["id_carte"], "type_transaction": "rechargement",
                    "montant": montant, "terminal_id": "BORNE-RH-01",
                    "reference_idempotence": f"GEN-TX-{compteur_transaction:07d}",
                    "label": None,
                }))
                e["solde_simule"] = round(e["solde_simule"] + montant, 2)
                e["prochain_rechargement"] = random.randint(*INTERVALLE_RECHARGEMENT_JOURS)
            else:
                e["prochain_rechargement"] -= 1

            anomalie_paiement = random.random() < TAUX_ANOMALIE_PAIEMENT
            if anomalie_paiement and e["solde_simule"] >= 4000:
                # Plafonné à 90% du solde simulé : le trigger recalcule le
                # vrai solde à l'insertion et rejette (exception) tout
                # paiement qui le passerait en négatif.
                montant = round(min(e["solde_simule"] * 0.9, random.uniform(6000, 12000)), 2)
                compteur_transaction += 1
                evenements.append((horodatage(jour, minute_du_jour(13 * 60, 120, 7 * 60, 20 * 60)), "transaction", {
                    "id_carte": e["id_carte"], "type_transaction": "paiement",
                    "montant": montant, "terminal_id": "TPE-CANTINE-01",
                    "reference_idempotence": f"GEN-TX-{compteur_transaction:07d}",
                    "label": "montant_extreme",
                }))
                e["solde_simule"] = round(e["solde_simule"] - montant, 2)
            elif random.random() < PROBABILITE_PAIEMENT_JOUR and e["solde_simule"] >= 300:
                plafond = min(3000, e["solde_simule"] * 0.7)
                montant = round(min(plafond, max(300, random.gauss(1200, 400))), 2)
                compteur_transaction += 1
                evenements.append((horodatage(jour, minute_du_jour(12 * 60 + 30, 40, 11 * 60, 14 * 60)), "transaction", {
                    "id_carte": e["id_carte"], "type_transaction": "paiement",
                    "montant": montant, "terminal_id": "TPE-CANTINE-01",
                    "reference_idempotence": f"GEN-TX-{compteur_transaction:07d}",
                    "label": None,
                }))
                e["solde_simule"] = round(e["solde_simule"] - montant, 2)

    evenements.sort(key=lambda ev: ev[0])
    return evenements


def inserer_evenements(conn, evenements: list[tuple[datetime, str, dict]]) -> dict[str, list[dict]]:
    labels: dict[str, list[dict]] = {"accesjournal": [], "transaction": []}
    for horodatage_evt, type_evt, payload in evenements:
        if type_evt == "acces":
            id_acces = conn.execute(
                text("""
                    INSERT INTO accesjournal (id_carte, id_zone, terminal_id, sens, resultat, horodatage)
                    VALUES (:id_carte, :id_zone, :terminal_id, :sens, 'autorise', :horodatage)
                    RETURNING id_acces
                """),
                {
                    "id_carte": payload["id_carte"], "id_zone": payload["id_zone"],
                    "terminal_id": payload["terminal_id"], "sens": payload["sens"],
                    "horodatage": horodatage_evt,
                },
            ).scalar_one()
            if payload["label"]:
                labels["accesjournal"].append({"id_acces": id_acces, "type_anomalie": payload["label"]})
        else:
            id_transaction = conn.execute(
                text("""
                    INSERT INTO transaction (id_carte, type_transaction, montant, terminal_id,
                                              reference_idempotence, created_at)
                    VALUES (:id_carte, :type_transaction, :montant, :terminal_id,
                            :reference_idempotence, :horodatage)
                    RETURNING id_transaction
                """),
                {
                    "id_carte": payload["id_carte"], "type_transaction": payload["type_transaction"],
                    "montant": payload["montant"], "terminal_id": payload["terminal_id"],
                    "reference_idempotence": payload["reference_idempotence"],
                    "horodatage": horodatage_evt,
                },
            ).scalar_one()
            if payload["label"]:
                labels["transaction"].append({"id_transaction": id_transaction, "type_anomalie": payload["label"]})
    return labels


def main() -> None:
    with engine.begin() as conn:
        deja_present = conn.execute(
            text("SELECT 1 FROM employe WHERE matricule LIKE 'SYN-EMP-%' LIMIT 1")
        ).scalar()
        if deja_present:
            raise SystemExit(
                "des employes SYN-EMP-* existent deja : generation non idempotente, "
                "nettoyer la base avant de relancer (pas d'upsert, meme convention que seed.py)"
            )

        zones, terminaux_zone = recuperer_referentiel(conn)
        employes = creer_employes_et_cartes(conn, NB_EMPLOYES)
        accorder_droits(conn, employes, zones)

        jour_debut = date.today() - timedelta(days=NB_JOURS_CALENDAIRES)
        evenements = generer_evenements(employes, zones, terminaux_zone, jour_debut, NB_JOURS_CALENDAIRES)
        labels = inserer_evenements(conn, evenements)

    chemin_labels = Path(__file__).resolve().parent / "data" / "labels_entrainement.json"
    chemin_labels.parent.mkdir(exist_ok=True)
    chemin_labels.write_text(json.dumps({
        "genere_le": datetime.now(timezone.utc).isoformat(),
        "nb_employes": NB_EMPLOYES,
        "nb_jours_calendaires": NB_JOURS_CALENDAIRES,
        "labels": labels,
    }, indent=2, ensure_ascii=False))

    print(
        f"Dataset genere : {NB_EMPLOYES} employes synthetiques, {len(evenements)} evenements inseres "
        f"({len(labels['accesjournal'])} anomalies acces, {len(labels['transaction'])} anomalies paiement). "
        f"Labels : {chemin_labels}"
    )


if __name__ == "__main__":
    main()
