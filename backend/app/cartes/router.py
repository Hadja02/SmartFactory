import hashlib
import secrets
from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.audit.service import inserer_entree_audit
from app.auth.dependencies import exiger_role, get_utilisateur_courant
from app.auth.schemas import EmployeConnecte
from app.auth.service import get_id_employe_par_matricule
from app.cartes.schemas import (
    CarteOut,
    CarteParcOut,
    EmissionCarteRequest,
    MonCompteOut,
    RevocationCarteRequest,
)
from app.cartes.service import (
    emettre_carte,
    get_carte,
    get_carte_active_par_employe,
    lister_cartes,
    revoquer_carte,
)
from app.core.config import settings
from db.connection import get_db
from securite.anti_clonage import deriver_cle_carte

DUREE_VALIDITE_JOURS = 365 * 3

router = APIRouter(prefix="/cartes", tags=["cartes"])


@router.get("", response_model=list[CarteParcOut])
def lister(
    statut: str | None = Query(None, pattern="^(active|suspendue|revoquee|perdue)$"),
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite", "superviseur")),
) -> list[CarteParcOut]:
    """Parc de cartes et porteurs.

    Sans cette route, révoquer une carte supposait d'en connaître
    l'identifiant numérique par un autre moyen que l'API : `GET
    /cartes/moi` ne renvoie que la sienne. Réservée à l'encadrement — la
    liste associe nominativement chaque employé à un solde.
    """
    return [CarteParcOut(**c) for c in lister_cartes(db, statut)]


@router.get("/moi", response_model=MonCompteOut)
def mon_compte(
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(get_utilisateur_courant),
) -> MonCompteOut:
    """Consulter solde et historique (cas d'usage employé). Filtré sur
    l'id_employe du JWT, jamais un id_carte arbitraire dans l'URL —
    tant que la RLS DB n'existe pas (cf. architecture.md), c'est cette
    ligne qui empêche un employé de voir la carte d'un autre."""
    carte = get_carte_active_par_employe(db, utilisateur.id_employe)
    if carte is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Aucune carte active")
    return MonCompteOut(**carte)


@router.post("", response_model=CarteOut, status_code=status.HTTP_201_CREATED)
def emettre(
    requete: EmissionCarteRequest,
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> CarteOut:
    """Émet une carte pour un employé — personnalisation simulée (UID +
    clé diversifiée) puis enregistrement en base.

    Aucune route ne créait de carte hors `db/seed.py` (superutilisateur) :
    le dashboard avait un formulaire d'émission qui ne touchait qu'un
    store local, sans jamais persister quoi que ce soit côté serveur.

    L'UID et la clé sont générés ici, jamais reçus du client — sinon
    n'importe quel appelant pourrait choisir l'identité cryptographique
    de la carte qu'il émet. Seule l'empreinte de la clé diversifiée est
    stockée (`reference_cle_diversifiee`), jamais la clé elle-même : en
    conditions réelles, la clé vit uniquement dans le HSM/SAM du terminal
    de personnalisation, jamais en base applicative.
    """
    if not settings.anti_clonage_cle_maitre_hex:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Anti-clonage non configuré (cle_maitre absente)",
        )

    id_employe = get_id_employe_par_matricule(db, requete.matricule_employe)
    if id_employe is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Employé introuvable ou inactif")

    uid = secrets.token_hex(5).upper()
    cle_maitre = bytes.fromhex(settings.anti_clonage_cle_maitre_hex)
    cle_diversifiee = deriver_cle_carte(cle_maitre, uid)
    reference_cle = hashlib.sha256(cle_diversifiee).hexdigest()

    try:
        carte = emettre_carte(
            db, id_employe, uid, reference_cle,
            requete.solde_initial, date.today() + timedelta(days=DUREE_VALIDITE_JOURS),
        )
    except IntegrityError:
        db.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Cet employé a déjà une carte active")

    inserer_entree_audit(
        db,
        id_acteur=utilisateur.id_employe,
        type_acteur=utilisateur.role,
        action="emission_carte",
        cible_table="carte",
        id_cible=carte["id_carte"],
        donnees_apres={"id_employe": id_employe, "uid": uid},
    )
    db.commit()

    return CarteOut(**carte)


@router.post("/{id_carte}/revoquer", response_model=CarteOut)
def revoquer(
    id_carte: int,
    requete: RevocationCarteRequest,
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite")),
) -> CarteOut:
    carte = get_carte(db, id_carte)
    if carte is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Carte introuvable")
    if carte["statut"] != "active":
        raise HTTPException(status.HTTP_409_CONFLICT, detail=f"Carte déjà {carte['statut']}")

    statut_avant = carte["statut"]
    revoquer_carte(db, id_carte)
    inserer_entree_audit(
        db,
        id_acteur=utilisateur.id_employe,
        type_acteur=utilisateur.role,
        action="revocation_carte",
        cible_table="carte",
        id_cible=id_carte,
        donnees_avant={"statut": statut_avant},
        donnees_apres={"statut": "revoquee", "motif": requete.motif},
    )
    db.commit()

    return CarteOut(id_carte=id_carte, uid=carte["uid"], statut="revoquee")
