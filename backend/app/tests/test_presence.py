"""Pointage : bascule entrée/sortie, désormais adossée à une carte
présentée à un lecteur authentifié plutôt qu'à un simple jeton."""

from app.tests.conftest import (
    client,
    entetes_jwt,
    entetes_terminal,
    reponse_defi,
    uid_carte,
)

_LECTEUR = "RFID-ATELIER-01"
_TPE = "TPE-CANTINE-01"


def _pointer(matricule: str, terminal: str = _LECTEUR, cle_maitre: bytes | None = None):
    uid = uid_carte(matricule)
    reponse = (
        reponse_defi(terminal, uid, cle_maitre=cle_maitre)
        if cle_maitre is not None
        else reponse_defi(terminal, uid)
    )
    return client.post(
        "/presence/badger",
        json={"uid_carte": uid, "reponse_defi": reponse},
        headers=entetes_terminal(terminal),
    )


def test_badger_ouvre_puis_ferme_la_session():
    r1 = _pointer("EMP002")
    assert r1.status_code == 200
    assert r1.json()["heure_sortie"] is None

    r2 = _pointer("EMP002")
    assert r2.status_code == 200
    assert r2.json()["id_presence"] == r1.json()["id_presence"]
    assert r2.json()["heure_sortie"] is not None


def test_pointage_sans_terminal_refuse():
    """Le défaut d'origine : un jeton suffisait, donc chacun pouvait
    pointer depuis n'importe quel navigateur."""
    reponse = client.post(
        "/presence/badger",
        json={"uid_carte": uid_carte("EMP002"), "reponse_defi": "00" * 32},
        headers=entetes_jwt("EMP002"),
    )
    assert reponse.status_code == 422


def test_pointage_avec_carte_clonee_refuse():
    assert _pointer("EMP002", cle_maitre=b"\xff" * 32).status_code == 401


def test_pointage_depuis_un_terminal_de_paiement_refuse():
    assert _pointer("EMP002", terminal=_TPE).status_code == 403


def test_carte_inconnue_refusee():
    reponse = client.post(
        "/presence/badger",
        json={"uid_carte": "UID_INEXISTANT", "reponse_defi": reponse_defi(_LECTEUR, "UID_INEXISTANT")},
        headers=entetes_terminal(_LECTEUR),
    )
    assert reponse.status_code == 404


def test_mon_historique():
    _pointer("EMP002")
    reponse = client.get("/presence/moi", headers=entetes_jwt("EMP002"))
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 1


def test_vue_globale_reservee_a_l_encadrement():
    assert client.get("/presence", headers=entetes_jwt("EMP001")).status_code == 403

    reponse = client.get("/presence", headers=entetes_jwt("EMP002"))
    assert reponse.status_code == 200
    if reponse.json():
        assert {"id_employe", "matricule", "nom", "prenom"} <= set(reponse.json()[0])


def test_vue_globale_refusee_sans_jeton():
    assert client.get("/presence").status_code == 401
