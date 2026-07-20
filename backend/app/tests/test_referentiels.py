"""Référentiels zones et cartes.

Ni l'un ni l'autre n'était lisible par l'API : badger exigeait un
identifiant de zone que rien ne permettait de découvrir, et révoquer une
carte supposait de connaître son identifiant numérique par un autre
moyen. Le tableau de bord codait donc les deux listes en dur.
"""

from app.tests.conftest import client, entetes_jwt


def test_zones_lisibles_par_tout_compte_authentifie():
    reponse = client.get("/zones", headers=entetes_jwt("EMP001"))
    assert reponse.status_code == 200

    zones = reponse.json()
    assert len(zones) >= 4
    assert {"id_zone", "nom_zone", "niveau_securite"} <= set(zones[0])
    assert any(z["nom_zone"] == "Salle serveurs" for z in zones)


def test_zones_refusees_sans_jeton():
    assert client.get("/zones").status_code == 401


def test_parc_de_cartes_reserve_a_l_encadrement():
    assert client.get("/cartes", headers=entetes_jwt("EMP001")).status_code == 403

    reponse = client.get("/cartes", headers=entetes_jwt("EMP002"))
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 4
    assert {"id_carte", "uid", "statut", "solde", "matricule"} <= set(reponse.json()[0])


def test_parc_filtrable_par_statut():
    reponse = client.get(
        "/cartes", params={"statut": "active"}, headers=entetes_jwt("EMP003")
    )
    assert reponse.status_code == 200
    assert all(c["statut"] == "active" for c in reponse.json())


def test_statut_inconnu_rejete():
    reponse = client.get(
        "/cartes", params={"statut": "n_importe_quoi"}, headers=entetes_jwt("EMP003")
    )
    assert reponse.status_code == 422
