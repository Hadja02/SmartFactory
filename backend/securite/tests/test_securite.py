"""Round-trips crypto : chiffrement AES, signature PKI, anti-clonage.
Autonome, pas de DB (le checkpoint bout-en-bout est testé côté API)."""

import os

from securite import anti_clonage, chiffrement, pki


def test_chiffrement_round_trip():
    blob = chiffrement.chiffrer(b"secret", "pass")
    assert chiffrement.dechiffrer(blob, "pass") == b"secret"


def test_chiffrement_mauvaise_passphrase_echoue():
    blob = chiffrement.chiffrer(b"secret", "pass")
    try:
        chiffrement.dechiffrer(blob, "faux")
        assert False, "aurait dû lever"
    except Exception:
        pass


def test_pki_signature_valide():
    priv, pub = pki.generer_paire_cles()
    sig = pki.signer(b"msg", priv)
    assert pki.verifier(b"msg", sig, pub)


def test_pki_message_falsifie_rejete():
    priv, pub = pki.generer_paire_cles()
    sig = pki.signer(b"msg", priv)
    assert not pki.verifier(b"msg-falsifie", sig, pub)


def test_anti_clonage_carte_legitime():
    cle_maitre, uid = os.urandom(32), "04A1B2C3D4"
    cle_carte = anti_clonage.deriver_cle_carte(cle_maitre, uid)
    defi = anti_clonage.generer_defi()
    assert anti_clonage.verifier_reponse(cle_maitre, uid, defi, anti_clonage.repondre_defi(cle_carte, defi))


def test_anti_clonage_clone_rejete():
    cle_maitre, uid = os.urandom(32), "04A1B2C3D4"
    clone = anti_clonage.deriver_cle_carte(os.urandom(32), uid)  # mauvaise clé maître
    defi = anti_clonage.generer_defi()
    assert not anti_clonage.verifier_reponse(cle_maitre, uid, defi, anti_clonage.repondre_defi(clone, defi))
