"""Limiteur de débit — logique pure, sans base ni serveur.

Le limiteur est ce qui empêche désormais de verrouiller le compte
d'autrui en cinq requêtes ; ses bornes méritent d'être vérifiées
directement, pas seulement à travers un appel HTTP.
"""

from app.core.limitation import LimiteurDebit


def test_laisse_passer_sous_la_limite():
    limiteur = LimiteurDebit(maximum=3, fenetre_secondes=60)
    assert [limiteur.autorise("10.0.0.1") for _ in range(3)] == [True, True, True]


def test_refuse_au_dela_de_la_limite():
    limiteur = LimiteurDebit(maximum=3, fenetre_secondes=60)
    for _ in range(3):
        limiteur.autorise("10.0.0.1")
    assert limiteur.autorise("10.0.0.1") is False


def test_les_cles_sont_comptees_separement():
    """Une adresse saturée ne doit pas bloquer les autres — sinon le
    limiteur devient lui-même le déni de service."""
    limiteur = LimiteurDebit(maximum=2, fenetre_secondes=60)
    limiteur.autorise("10.0.0.1")
    limiteur.autorise("10.0.0.1")

    assert limiteur.autorise("10.0.0.1") is False
    assert limiteur.autorise("10.0.0.2") is True


def test_la_fenetre_glisse():
    limiteur = LimiteurDebit(maximum=2, fenetre_secondes=0.05)
    limiteur.autorise("10.0.0.1")
    limiteur.autorise("10.0.0.1")
    assert limiteur.autorise("10.0.0.1") is False

    import time

    time.sleep(0.06)
    assert limiteur.autorise("10.0.0.1") is True


def test_le_nombre_de_cles_est_plafonne_meme_sans_expiration():
    """Une clé différente à chaque requête ne doit pas faire enfler la
    mémoire, y compris quand rien n'a le temps d'expirer : c'est
    exactement le cas d'un flot d'adresses usurpées."""
    limiteur = LimiteurDebit(maximum=1, fenetre_secondes=60, cles_max=10)

    for i in range(200):
        limiteur.autorise(f"10.0.0.{i}")

    assert len(limiteur._evenements) <= 10


def test_les_cles_expirees_sont_collectees():
    limiteur = LimiteurDebit(maximum=1, fenetre_secondes=0.01, cles_max=10)

    import time

    for i in range(10):
        limiteur.autorise(f"10.0.0.{i}")
    time.sleep(0.02)

    limiteur.autorise("10.0.0.200")
    assert len(limiteur._evenements) == 1
