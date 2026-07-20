"""Annuaire du personnel — réservé à l'encadrement, cf. app/employes/router.py."""

from app.tests.conftest import client, entetes_jwt


def test_annuaire_reserve_a_l_encadrement():
    assert client.get("/employes", headers=entetes_jwt("EMP001")).status_code == 403

    reponse = client.get("/employes", headers=entetes_jwt("EMP002"))
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 4  # 4 employés du seed
    assert {"id_employe", "matricule", "nom", "prenom", "role", "actif"} <= set(reponse.json()[0])


def test_annuaire_refuse_sans_jeton():
    assert client.get("/employes").status_code == 401


def test_annuaire_exclut_les_inactifs_par_defaut():
    reponse = client.get("/employes", headers=entetes_jwt("EMP003"))
    assert reponse.status_code == 200
    assert all(e["actif"] for e in reponse.json())
