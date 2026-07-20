"""Scoring live : appelé juste après un paiement ou un badgeage validé,
pour décider s'il faut lever une alerte dans `alerteia`.

Réutilise `features.py` (même code qu'à l'entraînement — évite le
train/serve skew) et les modèles sérialisés dans `artifacts/`. Ne
réentraîne jamais rien ici, seulement charge et interroge.

Best-effort par construction : si les modèles n'existent pas encore
(`entrainer_modele.py` jamais lancé) ou si le scoring échoue pour une
raison quelconque, la fonction appelante (paiement, badgeage) ne doit
jamais échouer à cause de l'IA — le scoring est une couche de
surveillance, pas une condition de la transaction elle-même.
"""

from pathlib import Path

import joblib
from sqlalchemy import text
from sqlalchemy.orm import Session

from ia.features import features_acces, features_paiement

ARTIFACTS_DIR = Path(__file__).resolve().parent / "artifacts"

_modeles_charges: dict[str, object] = {}


def _charger(nom: str):
    if nom not in _modeles_charges:
        chemin = ARTIFACTS_DIR / f"modele_{nom}.joblib"
        _modeles_charges[nom] = joblib.load(chemin) if chemin.exists() else None
    return _modeles_charges[nom]


def _gravite_depuis_score(score: float) -> str:
    """Heuristique simple, pas une vérité calibrée : plus le score
    (decision_function, négatif = anormal) est loin sous zéro, plus la
    gravité affichée est haute."""
    if score < -0.10:
        return "critique"
    if score < -0.05:
        return "haute"
    return "moyenne"


def scorer_et_alerter_paiement(db: Session, id_transaction: int) -> None:
    modele = _charger("paiement")
    if modele is None:
        return

    ligne = db.execute(
        text("""
            WITH paiements AS (
                SELECT id_transaction, id_carte, montant, created_at, solde_apres
                FROM transaction WHERE type_transaction = 'paiement'
            ),
            mediane AS (
                SELECT id_carte, percentile_cont(0.5) WITHIN GROUP (ORDER BY montant) AS m
                FROM paiements GROUP BY id_carte
            ),
            mad AS (
                SELECT p.id_carte, percentile_cont(0.5) WITHIN GROUP (ORDER BY abs(p.montant - md.m)) AS mad
                FROM paiements p JOIN mediane md ON md.id_carte = p.id_carte GROUP BY p.id_carte
            )
            SELECT p.id_transaction, p.montant, p.created_at, p.solde_apres,
                   md.m AS mediane_montant, mad.mad AS mad_montant,
                   percent_rank() OVER (PARTITION BY p.id_carte ORDER BY p.montant) AS rang_percentile,
                   (
                       SELECT max(r.created_at) FROM transaction r
                       WHERE r.id_carte = p.id_carte AND r.type_transaction = 'rechargement'
                         AND r.created_at <= p.created_at
                   ) AS dernier_rechargement
            FROM paiements p
            JOIN mediane md ON md.id_carte = p.id_carte
            JOIN mad ON mad.id_carte = p.id_carte
            WHERE p.id_transaction = :id
        """),
        {"id": id_transaction},
    ).mappings().first()
    if ligne is None:
        return

    solde_avant = float(ligne["solde_apres"]) + float(ligne["montant"])
    vecteur = features_paiement(
        float(ligne["montant"]), float(ligne["mediane_montant"]), float(ligne["mad_montant"]),
        float(ligne["rang_percentile"]), solde_avant, ligne["created_at"], ligne["dernier_rechargement"],
    )

    score = float(modele.decision_function([vecteur])[0])
    est_anomalie = modele.predict([vecteur])[0] == -1
    if not est_anomalie:
        return

    db.execute(
        text("""
            INSERT INTO alerteia (type_alerte, id_transaction, score_anomalie, gravite, statut, details)
            VALUES ('anomalie_paiement', :id_transaction, :score, :gravite, 'nouvelle', :details)
        """),
        {
            "id_transaction": id_transaction,
            "score": max(-1.0, min(1.0, score)),
            "gravite": _gravite_depuis_score(score),
            "details": '{"source": "scoring_live", "modele": "isolation_forest_paiement"}',
        },
    )


def scorer_et_alerter_acces(db: Session, id_acces: int) -> None:
    modele = _charger("acces")
    if modele is None:
        return

    ligne = db.execute(
        text("""
            WITH mediane_perso AS (
                SELECT id_carte, sens,
                       percentile_cont(0.5) WITHIN GROUP (
                           ORDER BY extract(hour FROM horodatage) * 60 + extract(minute FROM horodatage)
                       ) AS mediane_minute
                FROM accesjournal WHERE resultat = 'autorise' GROUP BY id_carte, sens
            )
            SELECT a.id_acces, a.horodatage, z.niveau_securite, mp.mediane_minute
            FROM accesjournal a
            JOIN zoneacces z ON z.id_zone = a.id_zone
            JOIN mediane_perso mp ON mp.id_carte = a.id_carte AND mp.sens = a.sens
            WHERE a.id_acces = :id AND a.resultat = 'autorise'
        """),
        {"id": id_acces},
    ).mappings().first()
    if ligne is None:
        return  # accès refusé : déjà expliqué par le trigger, pas du ressort du scoring

    vecteur = features_acces(ligne["niveau_securite"], ligne["horodatage"], float(ligne["mediane_minute"]))

    score = float(modele.decision_function([vecteur])[0])
    est_anomalie = modele.predict([vecteur])[0] == -1
    if not est_anomalie:
        return

    db.execute(
        text("""
            INSERT INTO alerteia (type_alerte, id_accesjournal, score_anomalie, gravite, statut, details)
            VALUES ('anomalie_acces', :id_accesjournal, :score, :gravite, 'nouvelle', :details)
        """),
        {
            "id_accesjournal": id_acces,
            "score": max(-1.0, min(1.0, score)),
            "gravite": _gravite_depuis_score(score),
            "details": '{"source": "scoring_live", "modele": "isolation_forest_acces"}',
        },
    )
