"""Extraction de features partagée entre entraînement et scoring — le
même code doit construire les vecteurs des deux côtés, sinon le modèle
voit des features différentes à l'entraînement et à l'inférence
(train/serve skew)."""

import math
from datetime import datetime

# Aucun rechargement observé avant ce paiement : grande valeur plutôt que
# None, un arbre de décision (IsolationForest) sait la traiter comme un
# cas extrême sans logique de branchement séparée.
SENTINEL_PAS_DE_RECHARGEMENT_HEURES = 24 * 365

NOMS_FEATURES_PAIEMENT = [
    "montant", "montant_relatif_mediane_carte", "z_score_robuste_mad", "rang_percentile_carte",
    "montant_sur_solde_avant", "heures_depuis_rechargement", "heure_sin", "heure_cos", "jour_semaine",
]
NOMS_FEATURES_ACCES = ["niveau_securite", "ecart_minute_personnel", "heure_sin", "heure_cos", "jour_semaine"]

# Constante du "modified Z-score" (Iglewicz & Hoaglin) : rend le MAD
# comparable à un écart-type sous hypothèse de normalité.
FACTEUR_MAD_VERS_ECART_TYPE = 0.6745


def _heure_cyclique(horodatage: datetime) -> tuple[float, float]:
    """sin/cos plutôt que l'heure brute : 23h59 et 00h01 doivent être
    proches numériquement, pas aux deux extrémités de l'échelle."""
    minute = horodatage.hour * 60 + horodatage.minute
    angle = 2 * math.pi * minute / 1440
    return math.sin(angle), math.cos(angle)


def features_paiement(
    montant: float, mediane_carte: float, mad_carte: float, rang_percentile: float, solde_avant: float,
    created_at: datetime, dernier_rechargement: datetime | None,
) -> list[float]:
    """mediane_carte/mad_carte (médiane + écart absolu médian des paiements
    de cette carte) plutôt que moyenne/écart-type : la moyenne et l'écart-
    type sont eux-mêmes tirés vers le haut par l'anomalie qu'on cherche à
    détecter (elle fait partie de son propre groupe de référence), ce qui
    dilue le signal. La médiane et le MAD ont un point de rupture bien plus
    élevé — un ou deux paiements extrêmes ne les déplacent quasiment pas.

    montant_sur_solde_avant (fraction du solde dépensée d'un coup) est un
    signal de fraude classique indépendant du profil habituel de la carte :
    vider 90% d'un compte en une transaction est suspect même pour une
    carte au solde/historique très variable."""
    heure_sin, heure_cos = _heure_cyclique(created_at)
    if dernier_rechargement is None:
        heures_depuis = float(SENTINEL_PAS_DE_RECHARGEMENT_HEURES)
    else:
        heures_depuis = (created_at - dernier_rechargement).total_seconds() / 3600

    mad_sur = mad_carte if mad_carte > 1e-6 else 1.0  # historique trop homogène (MAD=0) : évite la division par zéro
    z_score_robuste = FACTEUR_MAD_VERS_ECART_TYPE * (montant - mediane_carte) / mad_sur
    montant_relatif = montant / mediane_carte if mediane_carte > 1e-6 else montant
    montant_sur_solde_avant = montant / solde_avant if solde_avant > 1e-6 else 1.0

    return [
        montant, montant_relatif, z_score_robuste, rang_percentile, montant_sur_solde_avant,
        heures_depuis, heure_sin, heure_cos, float(created_at.weekday()),
    ]


def features_acces(niveau_securite: int, horodatage: datetime, mediane_minute_personnelle: float) -> list[float]:
    """ecart_minute_personnel : écart en minutes par rapport à l'heure
    médiane habituelle de CETTE carte pour ce sens (entrée/sortie), pas la
    moyenne globale de tout le monde — un employé qui arrive toujours à
    6h30 n'est pas anormal à 6h30 même si la moyenne usine est 8h."""
    heure_sin, heure_cos = _heure_cyclique(horodatage)
    minute_du_jour = horodatage.hour * 60 + horodatage.minute
    ecart_minute_personnel = minute_du_jour - mediane_minute_personnelle
    return [float(niveau_securite), ecart_minute_personnel, heure_sin, heure_cos, float(horodatage.weekday())]
