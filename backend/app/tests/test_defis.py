"""Magasin de défis anti-clonage — logique pure, sans base ni serveur.

Deux défauts vivaient ici : le défi était indexé sur le seul UID, si
bien qu'une demande écrasait celle d'un autre terminal, et rien ne
bornait la taille du magasin. Ces tests fixent les deux comportements.
"""

import pytest

from app.acces.service import (
    defis_en_attente,
    generer_defi_pour_carte,
    reinitialiser_defis,
    verifier_reponse_defi,
)
from securite.anti_clonage import deriver_cle_carte, repondre_defi

_CLE_MAITRE = b"\x11" * 32
_UID = "04A1B2C3D4"


@pytest.fixture(autouse=True)
def _magasin_vierge():
    reinitialiser_defis()
    yield
    reinitialiser_defis()


def _reponse(cle_maitre: bytes, uid: str, defi: bytes) -> bytes:
    return repondre_defi(deriver_cle_carte(cle_maitre, uid), defi)


def test_reponse_legitime_acceptee():
    defi = generer_defi_pour_carte("RFID-01", _UID, plafond=10)
    assert verifier_reponse_defi(_CLE_MAITRE, "RFID-01", _UID, _reponse(_CLE_MAITRE, _UID, defi))


def test_clone_rejete():
    """UID copié, clé maître inconnue : la clé diversifiée diffère."""
    defi = generer_defi_pour_carte("RFID-01", _UID, plafond=10)
    assert not verifier_reponse_defi(
        _CLE_MAITRE, "RFID-01", _UID, _reponse(b"\xff" * 32, _UID, defi)
    )


def test_defi_consomme_une_seule_fois():
    """Un défi rejouable serait un défi inutile."""
    defi = generer_defi_pour_carte("RFID-01", _UID, plafond=10)
    reponse = _reponse(_CLE_MAITRE, _UID, defi)

    assert verifier_reponse_defi(_CLE_MAITRE, "RFID-01", _UID, reponse)
    assert not verifier_reponse_defi(_CLE_MAITRE, "RFID-01", _UID, reponse)


def test_defi_lie_au_terminal_emetteur():
    """Le défi émis pour un terminal ne vaut pas pour un autre : c'est ce
    qui empêche un tiers de consommer le défi d'un lecteur légitime."""
    defi = generer_defi_pour_carte("RFID-01", _UID, plafond=10)
    reponse = _reponse(_CLE_MAITRE, _UID, defi)

    assert not verifier_reponse_defi(_CLE_MAITRE, "RFID-02", _UID, reponse)
    assert verifier_reponse_defi(_CLE_MAITRE, "RFID-01", _UID, reponse)


def test_demande_concurrente_n_ecrase_pas_le_defi_du_voisin():
    """Le défaut d'origine : indexé sur le seul UID, un second appel
    écrasait le premier, et le badgeage légitime échouait."""
    defi_un = generer_defi_pour_carte("RFID-01", _UID, plafond=10)
    generer_defi_pour_carte("RFID-02", _UID, plafond=10)  # l'intrus

    assert verifier_reponse_defi(
        _CLE_MAITRE, "RFID-01", _UID, _reponse(_CLE_MAITRE, _UID, defi_un)
    )


def test_reponse_sans_defi_prealable_rejetee():
    assert not verifier_reponse_defi(_CLE_MAITRE, "RFID-01", "UID_SANS_DEFI", b"\x00" * 32)


def test_plafond_refuse_au_lieu_de_gonfler():
    """Atteint le plafond : le magasin refuse plutôt que de croître sans
    fin. Un badgeage de plus échoue, la mémoire du process tient."""
    for i in range(5):
        generer_defi_pour_carte("RFID-01", f"UID{i}", plafond=5)

    assert defis_en_attente() == 5
    with pytest.raises(MemoryError):
        generer_defi_pour_carte("RFID-01", "UID_DE_TROP", plafond=5)


def test_renouveler_un_defi_existant_ne_compte_pas_double():
    """Redemander un défi pour le même couple terminal/carte remplace le
    précédent : le plafond ne doit pas s'y opposer."""
    for i in range(5):
        generer_defi_pour_carte("RFID-01", f"UID{i}", plafond=5)

    generer_defi_pour_carte("RFID-01", "UID0", plafond=5)
    assert defis_en_attente() == 5
