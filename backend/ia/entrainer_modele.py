"""Entraîne les modèles Isolation Forest (paiement, accès) sur les
données en DB, évalue contre les anomalies injectées connues
(backend/ia/data/labels_entrainement.json, généré par
generer_dataset_entrainement.py) et sérialise les modèles dans
backend/ia/artifacts/.

Le modèle accès n'est entraîné que sur les badgeages resultat='autorise' :
un refus (droit manquant, anti-passback) est déjà expliqué de façon
déterministe par le trigger DB (motif_refus) — l'IA sert à repérer les
accès statistiquement anormaux PARMI ceux déjà autorisés (ex: horaire
inhabituel), pas à ré-expliquer une règle déjà appliquée.

Usage : python -m ia.entrainer_modele (depuis backend/, DATABASE_URL
pointant vers un rôle avec SELECT sur transaction/accesjournal/zoneacces
— aucune écriture ici, smart_factory_app suffit)."""

import json
from pathlib import Path

import joblib
import numpy as np
from sklearn.ensemble import IsolationForest
from sklearn.metrics import classification_report
from sqlalchemy import text

from db.connection import engine
from ia.features import NOMS_FEATURES_ACCES, NOMS_FEATURES_PAIEMENT, features_acces, features_paiement


# Hyperparamètre le plus déterminant des deux modèles — largement devant
# le choix des features (mesuré empiriquement sur ce dataset : à features
# identiques, ajuster ce seul paramètre a fait grimper le recall paiement
# de 0.48 à 0.81). Une valeur UNIQUE pour les deux modèles serait fausse :
# le taux d'anomalies réel diffère largement entre paiement (~6% ici) et
# accès (~1% ici), donc un seul chiffre partagé pénalise forcément l'un
# des deux (constaté : contamination=0.05 partagée faisait chuter la
# precision accès à 0.24). Ces valeurs restent des points de départ
# raisonnables, pas une vérité mesurée sur un vrai taux de fraude — en
# production, à retuner contre la capacité réelle de l'équipe sécurité à
# traiter des alertes (compromis precision/recall), pas contre un taux
# qu'on ne peut pas connaître à l'avance.
CONTAMINATION_PAIEMENT = 0.07
CONTAMINATION_ACCES = 0.025
RANDOM_STATE = 42
ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"
CHEMIN_LABELS = Path(__file__).resolve().parent / "data" / "labels_entrainement.json"


def charger_paiements(conn) -> tuple[list[int], np.ndarray]:
    lignes = conn.execute(text("""
        WITH paiements AS (
            SELECT id_transaction, id_carte, montant, created_at
            FROM transaction
            WHERE type_transaction = 'paiement'
        ),
        mediane AS (
            SELECT id_carte,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY montant) AS mediane_montant
            FROM paiements
            GROUP BY id_carte
        ),
        mad AS (
            -- median absolute deviation : robuste au(x) outlier(s) qu'on
            -- cherche justement à détecter, contrairement à stddev_samp.
            SELECT p.id_carte,
                   percentile_cont(0.5) WITHIN GROUP (ORDER BY abs(p.montant - m.mediane_montant)) AS mad_montant
            FROM paiements p JOIN mediane m ON m.id_carte = p.id_carte
            GROUP BY p.id_carte
        )
        SELECT p.id_transaction, p.montant, p.created_at, t.solde_apres,
               m.mediane_montant, mad.mad_montant,
               percent_rank() OVER (PARTITION BY p.id_carte ORDER BY p.montant) AS rang_percentile,
               (
                   SELECT max(r.created_at) FROM transaction r
                   WHERE r.id_carte = p.id_carte AND r.type_transaction = 'rechargement'
                     AND r.created_at <= p.created_at
               ) AS dernier_rechargement
        FROM paiements p
        JOIN transaction t ON t.id_transaction = p.id_transaction
        JOIN mediane m ON m.id_carte = p.id_carte
        JOIN mad ON mad.id_carte = p.id_carte
        ORDER BY p.created_at
    """)).mappings().all()

    ids = [ligne["id_transaction"] for ligne in lignes]
    X = np.array([
        features_paiement(
            float(l["montant"]), float(l["mediane_montant"]), float(l["mad_montant"]),
            float(l["rang_percentile"]), float(l["solde_apres"]) + float(l["montant"]),
            l["created_at"], l["dernier_rechargement"],
        )
        for l in lignes
    ])
    return ids, X


def charger_acces(conn) -> tuple[list[int], np.ndarray]:
    lignes = conn.execute(text("""
        WITH mediane_perso AS (
            SELECT id_carte, sens,
                   percentile_cont(0.5) WITHIN GROUP (
                       ORDER BY extract(hour FROM horodatage) * 60 + extract(minute FROM horodatage)
                   ) AS mediane_minute
            FROM accesjournal
            WHERE resultat = 'autorise'
            GROUP BY id_carte, sens
        )
        SELECT a.id_acces, a.horodatage, z.niveau_securite, mp.mediane_minute
        FROM accesjournal a
        JOIN zoneacces z ON z.id_zone = a.id_zone
        JOIN mediane_perso mp ON mp.id_carte = a.id_carte AND mp.sens = a.sens
        WHERE a.resultat = 'autorise'
        ORDER BY a.horodatage
    """)).mappings().all()

    ids = [ligne["id_acces"] for ligne in lignes]
    X = np.array([
        features_acces(l["niveau_securite"], l["horodatage"], float(l["mediane_minute"]))
        for l in lignes
    ])
    return ids, X


def charger_labels_connus() -> dict[str, set[int]]:
    """Anomalies injectées par generer_dataset_entrainement.py — un jeu de
    validation, jamais disponible ainsi en production réelle."""
    if not CHEMIN_LABELS.exists():
        return {"accesjournal": set(), "transaction": set()}
    contenu = json.loads(CHEMIN_LABELS.read_text())
    return {
        "accesjournal": {l["id_acces"] for l in contenu["labels"]["accesjournal"]},
        "transaction": {l["id_transaction"] for l in contenu["labels"]["transaction"]},
    }


def entrainer_et_evaluer(
    nom: str, ids: list[int], X: np.ndarray, ids_anomalies_connues: set[int],
    noms_features: list[str], contamination: float,
) -> IsolationForest | None:
    if len(ids) < 20:
        print(f"[{nom}] trop peu de lignes ({len(ids)}) pour entrainer — genere un dataset d'abord")
        return None

    modele = IsolationForest(n_estimators=300, contamination=contamination, random_state=RANDOM_STATE)
    modele.fit(X)
    predictions = modele.predict(X)  # -1 = anomalie, 1 = normal

    print(f"\n[{nom}] {len(ids)} lignes, features={noms_features}")
    ids_connus_presents = ids_anomalies_connues & set(ids)
    if ids_connus_presents:
        y_vrai = np.array([1 if i in ids_anomalies_connues else 0 for i in ids])
        y_predit = (predictions == -1).astype(int)
        print(classification_report(y_vrai, y_predit, target_names=["normal", "anomalie"], zero_division=0))
    else:
        print("  pas de labels connus pour ce jeu (dataset genere sans labels, ou modele scoré différemment)")

    return modele


def main() -> None:
    ARTIFACTS_DIR.mkdir(exist_ok=True)
    labels = charger_labels_connus()

    with engine.connect() as conn:
        ids_paiement, X_paiement = charger_paiements(conn)
        ids_acces, X_acces = charger_acces(conn)

    modele_paiement = entrainer_et_evaluer(
        "paiement", ids_paiement, X_paiement, labels["transaction"], NOMS_FEATURES_PAIEMENT, CONTAMINATION_PAIEMENT
    )
    modele_acces = entrainer_et_evaluer(
        "acces", ids_acces, X_acces, labels["accesjournal"], NOMS_FEATURES_ACCES, CONTAMINATION_ACCES
    )

    if modele_paiement is not None:
        joblib.dump(modele_paiement, ARTIFACTS_DIR / "modele_paiement.joblib")
    if modele_acces is not None:
        joblib.dump(modele_acces, ARTIFACTS_DIR / "modele_acces.joblib")


if __name__ == "__main__":
    main()
