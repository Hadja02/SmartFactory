"""Monétique de bout en bout : preuve anti-clonage sur le débit, crédit
réservé à l'encadrement, idempotence et solde insuffisant remontés en
codes HTTP propres depuis les exceptions du déclencheur DB."""

from app.tests.conftest import (
    client,
    entetes_jwt,
    entetes_terminal,
    reponse_defi,
    uid_carte,
)

_TPE = "TPE-CANTINE-01"
_BORNE = "BORNE-RH-01"  # terminal_paiement sans zone fixe
_LECTEUR = "RFID-ATELIER-01"


def _paiement(uid: str, montant, reference: str, terminal: str = _TPE):
    return client.post(
        "/transactions",
        json={
            "uid_carte": uid,
            "montant": montant,
            "reference_idempotence": reference,
            "reponse_defi": reponse_defi(terminal, uid),
        },
        headers=entetes_terminal(terminal),
    )


def test_paiement_reussi():
    reponse = _paiement(uid_carte("EMP002"), "10.00", "TX-API-0001")
    assert reponse.status_code == 200
    assert "solde_apres" in reponse.json()


def test_paiement_exige_la_preuve_anti_clonage():
    """Une carte dont on n'avait copié que l'UID était refusée à la porte
    mais acceptée à la caisse : le débit n'exigeait aucune preuve."""
    uid = uid_carte("EMP002")
    reponse = client.post(
        "/transactions",
        json={
            "uid_carte": uid,
            "montant": "10.00",
            "reference_idempotence": "TX-API-CLONE1",
            "reponse_defi": reponse_defi(_TPE, uid, cle_maitre=b"\xff" * 32),
        },
        headers=entetes_terminal(_TPE),
    )
    assert reponse.status_code == 401


def test_lecteur_de_porte_ne_peut_pas_encaisser():
    """La clé d'un lecteur RFID suffisait à débiter n'importe quelle carte."""
    uid = uid_carte("EMP002")
    reponse = _paiement(uid, "10.00", "TX-API-LECTEUR", terminal=_LECTEUR)
    assert reponse.status_code == 403


def test_idempotence_retry_rejete():
    uid = uid_carte("EMP002")
    assert _paiement(uid, "10.00", "TX-API-0002").status_code == 200
    # Retry réseau simulé : même référence, la transaction n'est pas rejouée.
    assert _paiement(uid, "10.00", "TX-API-0002").status_code == 409


def test_solde_insuffisant_rejete():
    reponse = _paiement(uid_carte("EMP004"), "999999.00", "TX-API-0003")
    assert reponse.status_code == 422


def test_montant_sous_le_centime_rejete():
    """En `float`, 0.001 passait le contrôle « strictement positif » puis
    s'arrondissait à 0,00 en base."""
    reponse = _paiement(uid_carte("EMP002"), "0.001", "TX-API-0004")
    assert reponse.status_code == 422


def test_montant_au_dela_du_plafond_rejete():
    reponse = _paiement(uid_carte("EMP002"), "99999999.00", "TX-API-0005")
    assert reponse.status_code == 422


# --------------------------------------------------------------------
# Crédits — le trou le plus coûteux : n'importe quelle clé de terminal
# créditait la carte de son choix d'un montant arbitraire.
# --------------------------------------------------------------------


def _rechargement(uid: str, entetes_role: dict, reference: str, montant="500.00"):
    return client.post(
        "/transactions/rechargement",
        json={
            "uid_carte": uid,
            "type_transaction": "rechargement",
            "montant": montant,
            "reference_idempotence": reference,
            "motif": "Rechargement au guichet",
        },
        headers={**entetes_terminal(_BORNE), **entetes_role},
    )


def test_credit_refuse_sans_compte_d_encadrement():
    reponse = client.post(
        "/transactions/rechargement",
        json={
            "uid_carte": uid_carte("EMP002"),
            "type_transaction": "rechargement",
            "montant": "500.00",
            "reference_idempotence": "TX-CREDIT-0001",
            "motif": "Tentative sans jeton",
        },
        headers=entetes_terminal(_BORNE),
    )
    assert reponse.status_code == 401


def test_credit_refuse_a_un_employe_simple():
    reponse = _rechargement(uid_carte("EMP002"), entetes_jwt("EMP001"), "TX-CREDIT-0002")
    assert reponse.status_code == 403


def test_credit_accepte_pour_un_superviseur():
    reponse = _rechargement(uid_carte("EMP002"), entetes_jwt("EMP002"), "TX-CREDIT-0003")
    assert reponse.status_code == 200
    assert reponse.json()["statut"] == "reussie"


def test_credit_laisse_une_trace_nominative():
    """Créditer une carte engage de l'argent : l'opération doit être
    attribuable à quelqu'un."""
    _rechargement(uid_carte("EMP002"), entetes_jwt("EMP003"), "TX-CREDIT-0004")

    journal = client.get(
        "/audit", params={"limite": 5, "cible_table": "transaction"},
        headers=entetes_jwt("EMP003"),
    ).json()
    assert any(e["action"] == "credit_carte" for e in journal)


def test_paiement_ne_peut_plus_crediter():
    """Le crédit passait par un simple `type_transaction` dans le corps
    du paiement : le champ n'existe plus sur cette route."""
    uid = uid_carte("EMP002")
    reponse = client.post(
        "/transactions",
        json={
            "uid_carte": uid,
            "type_transaction": "rechargement",
            "montant": "500.00",
            "reference_idempotence": "TX-API-0006",
            "reponse_defi": reponse_defi(_TPE, uid),
        },
        headers=entetes_terminal(_TPE),
    )
    # Le champ est ignoré : l'opération est un débit, ou rien.
    assert reponse.status_code in (200, 422)
    if reponse.status_code == 200:
        historique = client.get("/transactions/moi", headers=entetes_jwt("EMP002")).json()
        assert historique[0]["type_transaction"] == "paiement"


def test_mon_historique_contient_les_transactions_du_seed():
    reponse = client.get("/transactions/moi", headers=entetes_jwt("EMP001"))
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 3  # 3 transactions EMP001 dans seed.py


def test_vue_globale_reservee_a_l_encadrement():
    assert client.get("/transactions", headers=entetes_jwt("EMP001")).status_code == 403

    reponse = client.get("/transactions", headers=entetes_jwt("EMP002"))
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 4  # 4 transactions du seed toutes cartes confondues
    assert {"id_carte", "uid", "matricule", "nom", "prenom"} <= set(reponse.json()[0])


def test_vue_globale_refusee_sans_jeton():
    assert client.get("/transactions").status_code == 401
