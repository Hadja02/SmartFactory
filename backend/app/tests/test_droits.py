"""Octroi et reprise d'un accès temporaire (cas d'usage superviseur)."""

from app.tests.conftest import client, entetes_jwt


def _accorder(matricule_acteur: str, matricule_cible: str, id_zone: int, **extra):
    return client.post(
        "/droits",
        json={"matricule_employe": matricule_cible, "id_zone": id_zone, **extra},
        headers=entetes_jwt(matricule_acteur),
    )


def _droit_actif(matricule_cible: str, id_zone: int) -> int:
    """Identifiant d'un droit actif sur cette zone, en l'accordant au
    besoin. Rend les tests de reprise indépendants de l'ordre
    d'exécution : un droit peut déjà exister, du seed ou d'un test
    précédent, auquel cas l'octroi répond 409."""
    reponse = _accorder("EMP003", matricule_cible, id_zone)
    if reponse.status_code == 200:
        return reponse.json()["id_droit"]

    assert reponse.status_code == 409
    droits = client.get(
        "/droits", params={"id_zone": id_zone}, headers=entetes_jwt("EMP003")
    ).json()
    return next(d["id_droit"] for d in droits if d["matricule"] == matricule_cible)


def test_superviseur_accorde_acces_temporaire():
    # EMP002 (superviseur) a lui-même accès à « Quai de chargement » (id_zone=4)
    reponse = _accorder("EMP002", "EMP001", 4)
    assert reponse.status_code == 200
    assert reponse.json()["id_zone"] == 4
    assert reponse.json()["actif"] is True


def test_superviseur_ne_peut_pas_deleguer_une_zone_hors_de_sa_portee():
    # EMP002 n'a lui-même pas accès à « Salle serveurs » (id_zone=3, niveau 5)
    assert _accorder("EMP002", "EMP001", 3).status_code == 403


def test_admin_securite_peut_deleguer_nimporte_quelle_zone():
    # admin_securite n'est pas borné par ses propres droits : il peut déjà
    # tout auditer et tout révoquer.
    assert _accorder("EMP003", "EMP004", 3).status_code == 200


def test_employe_normal_ne_peut_pas_accorder():
    assert _accorder("EMP001", "EMP004", 2).status_code == 403


def test_droit_deja_actif_rejete():
    # EMP001 a déjà un droit actif sur « Atelier production » (id_zone=1) via seed.py
    assert _accorder("EMP002", "EMP001", 1).status_code == 409


def test_employe_inconnu_404():
    assert _accorder("EMP002", "INCONNU", 1).status_code == 404


def test_date_fin_passee_rejetee():
    reponse = _accorder("EMP002", "EMP004", 2, date_fin="2020-01-01T00:00:00Z")
    assert reponse.status_code == 422


# --------------------------------------------------------------------
# Lecture et reprise — l'API savait accorder, jamais reprendre.
# --------------------------------------------------------------------


def test_lister_droits_reserve_a_l_encadrement():
    assert client.get("/droits", headers=entetes_jwt("EMP001")).status_code == 403

    reponse = client.get("/droits", headers=entetes_jwt("EMP002"))
    assert reponse.status_code == 200
    assert len(reponse.json()) >= 1
    assert {"id_droit", "matricule", "nom_zone", "matricule_accordant"} <= set(reponse.json()[0])


def test_reprendre_un_droit_le_desactive():
    """Un accès octroyé par erreur ne se retirait qu'en SQL direct."""
    id_droit = _droit_actif("EMP004", 2)

    assert client.delete(f"/droits/{id_droit}", headers=entetes_jwt("EMP003")).status_code == 204

    actifs = client.get("/droits", headers=entetes_jwt("EMP003")).json()
    assert all(d["id_droit"] != id_droit for d in actifs)

    tous = client.get(
        "/droits", params={"inclure_inactifs": True}, headers=entetes_jwt("EMP003")
    ).json()
    repris = next(d for d in tous if d["id_droit"] == id_droit)
    assert repris["actif"] is False


def test_reprendre_deux_fois_rejete():
    id_droit = _droit_actif("EMP004", 4)
    assert client.delete(f"/droits/{id_droit}", headers=entetes_jwt("EMP003")).status_code == 204
    assert client.delete(f"/droits/{id_droit}", headers=entetes_jwt("EMP003")).status_code == 409


def test_reprendre_un_droit_inconnu_404():
    assert client.delete("/droits/999999", headers=entetes_jwt("EMP003")).status_code == 404


def test_superviseur_borne_a_ses_zones_pour_reprendre():
    """Même limite qu'à l'octroi : sans elle, un superviseur pourrait
    retirer un accès à une zone qui ne le regarde pas."""
    id_droit = _droit_actif("EMP004", 3)  # salle serveurs
    assert client.delete(f"/droits/{id_droit}", headers=entetes_jwt("EMP002")).status_code == 403


def test_employe_normal_ne_peut_pas_reprendre():
    id_droit = _droit_actif("EMP004", 2)
    assert client.delete(f"/droits/{id_droit}", headers=entetes_jwt("EMP001")).status_code == 403
