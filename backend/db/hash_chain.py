"""Formule de hash chaining pour journalaudit — partagée entre seed.py et
backend/app/, pour qu'un seul endroit définisse le calcul (une formule
dupliquée qui diverge silencieusement casserait la vérification de
la chaîne sans que rien ne le signale)."""

import hashlib

GENESIS_HASH = "0" * 64


def calculer_hash(
    id_acteur, type_acteur, action, cible_table, id_cible,
    donnees_avant_json, donnees_apres_json, hash_precedent,
) -> str:
    # donnees_avant/apres inclus : sinon le contenu sensible (motif de
    # révocation, ancien/nouveau statut...) n'est pas couvert par la
    # chaîne, et pourrait être réécrit sans casser verifier_integrite_chaine().
    contenu = (
        f"{id_acteur}|{type_acteur}|{action}|{cible_table}|{id_cible}|"
        f"{donnees_avant_json}|{donnees_apres_json}|{hash_precedent}"
    )
    return hashlib.sha256(contenu.encode()).hexdigest()
