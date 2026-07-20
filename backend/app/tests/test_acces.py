"""Badgeage de bout en bout : défi-réponse anti-clonage réel, contrôle du
terminal, puis le déclencheur DB tranche (l'app propose toujours
resultat='autorise' et laisse Postgres décider)."""

from app.tests.conftest import (
    client,
    entetes_jwt,
    entetes_terminal,
    reponse_defi,
    uid_carte,
)

_LECTEUR = "RFID-ATELIER-01"  # rattaché à « Atelier production » (id_zone=1)
_TPE = "TPE-CANTINE-01"


def test_badgeage_autorise_avec_droit():
    uid = uid_carte("EMP001")
    reponse = client.post(
        "/acces",
        json={"uid_carte": uid, "sens": "entree", "reponse_defi": reponse_defi(_LECTEUR, uid)},
        headers=entetes_terminal(_LECTEUR),
    )
    assert reponse.status_code == 200
    # EMP001 a déjà badgé 'entree' via seed.py : 2e entrée consécutive -> anti-passback
    assert reponse.json()["resultat"] == "refuse"
    assert reponse.json()["motif_refus"] == "anti_passback_entree_repetee"


def test_terminal_non_authentifie_rejete():
    uid = uid_carte("EMP001")
    reponse = client.post(
        "/acces",
        json={"uid_carte": uid, "sens": "entree", "reponse_defi": "00" * 32},
        headers=entetes_terminal(_LECTEUR, cle="mauvaise-cle"),
    )
    assert reponse.status_code == 401


def test_terminal_absent_rejete():
    """Sans en-têtes d'identification, la requête n'est même pas formée."""
    uid = uid_carte("EMP001")
    reponse = client.post(
        "/acces", json={"uid_carte": uid, "sens": "entree", "reponse_defi": "00" * 32}
    )
    assert reponse.status_code == 422


def test_terminal_de_paiement_ne_peut_pas_ouvrir_une_porte():
    """La clé d'un TPE ouvrait n'importe quelle porte : le type de
    terminal existait en base sans que personne ne le lise."""
    uid = uid_carte("EMP001")
    reponse = client.post(
        "/acces",
        json={"uid_carte": uid, "sens": "entree", "reponse_defi": reponse_defi(_TPE, uid)},
        headers=entetes_terminal(_TPE),
    )
    assert reponse.status_code == 403


def test_zone_imposee_par_le_terminal():
    """Un id_zone glissé dans le corps est ignoré : la zone vient de
    l'inscription du lecteur, sinon un terminal d'atelier pouvait
    journaliser un passage en salle serveurs."""
    uid = uid_carte("EMP003")
    reponse = client.post(
        "/acces",
        json={
            "uid_carte": uid,
            "sens": "entree",
            "reponse_defi": reponse_defi(_LECTEUR, uid),
            "id_zone": 3,  # salle serveurs — tentative de détournement
        },
        headers=entetes_terminal(_LECTEUR),
    )
    assert reponse.status_code == 200

    journal = client.get("/acces", params={"limite": 1}, headers=entetes_jwt("EMP003")).json()
    assert journal[0]["id_zone"] == 1
    assert journal[0]["nom_zone"] == "Atelier production"


def test_carte_inconnue_404():
    uid = "UID_INEXISTANT"
    reponse = client.post(
        "/acces",
        json={"uid_carte": uid, "sens": "entree", "reponse_defi": reponse_defi(_LECTEUR, uid)},
        headers=entetes_terminal(_LECTEUR),
    )
    assert reponse.status_code == 404


def test_clone_rejete_mauvaise_reponse_defi():
    """UID copié, mais la clé maître réelle est inconnue -> mauvaise clé
    diversifiée -> mauvaise réponse au défi."""
    uid = uid_carte("EMP001")
    reponse = client.post(
        "/acces",
        json={
            "uid_carte": uid,
            "sens": "entree",
            "reponse_defi": reponse_defi(_LECTEUR, uid, cle_maitre=b"\xff" * 32),
        },
        headers=entetes_terminal(_LECTEUR),
    )
    assert reponse.status_code == 401


def test_defi_non_demande_rejete():
    """Répondre sans avoir demandé de défi (ou défi déjà consommé)."""
    reponse = client.post(
        "/acces",
        json={"uid_carte": "UID_SANS_DEFI", "sens": "entree", "reponse_defi": "00" * 32},
        headers=entetes_terminal(_LECTEUR),
    )
    assert reponse.status_code == 401


def test_defi_exige_un_terminal_authentifie():
    """La route était ouverte à tous : n'importe qui pouvait écraser le
    défi en attente d'un lecteur légitime, bloquant ses badgeages."""
    uid = uid_carte("EMP001")
    assert client.post("/acces/defi", json={"uid_carte": uid}).status_code == 422

    reponse = client.post(
        "/acces/defi",
        json={"uid_carte": uid},
        headers=entetes_terminal(_LECTEUR, cle="mauvaise-cle"),
    )
    assert reponse.status_code == 401


def test_journal_acces_reserve_a_l_encadrement():
    assert client.get("/acces", headers=entetes_jwt("EMP001")).status_code == 403
    assert client.get("/acces", headers=entetes_jwt("EMP002")).status_code == 200


def test_journal_acces_limite_bornee():
    """Une limite libre déversait tout le journal, et une limite négative
    faisait échouer le LIMIT côté Postgres — donc un 500."""
    entetes = entetes_jwt("EMP003")
    assert client.get("/acces", params={"limite": 0}, headers=entetes).status_code == 422
    assert client.get("/acces", params={"limite": -1}, headers=entetes).status_code == 422
    assert client.get("/acces", params={"limite": 5000}, headers=entetes).status_code == 422
