from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.auth.dependencies import get_utilisateur_courant
from app.auth.schemas import EmployeConnecte, LoginRequest, TokenResponse
from app.auth.service import (
    enregistrer_connexion_reussie,
    enregistrer_echec_connexion,
    get_employe_avec_identifiant,
)
from app.core.config import settings
from app.core.limitation import LimiteurDebit
from app.core.security import HASH_FACTICE, creer_token_acces, verifier_password
from db.connection import get_db

router = APIRouter(prefix="/auth", tags=["auth"])

_ERREUR_IDENTIFIANTS = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED, detail="Matricule ou mot de passe incorrect"
)

# Compté par origine, pas par compte : le verrouillage après cinq échecs
# protège le mot de passe mais se retourne en arme, cinq requêtes
# suffisant à verrouiller n'importe quel employé. Freiner l'appelant
# avant d'en arriver là rend cette nuisance coûteuse — et borne le CPU
# que bcrypt consomme sur commande.
_limiteur_login = LimiteurDebit(maximum=settings.limite_login_par_minute, fenetre_secondes=60)


@router.post("/login", response_model=TokenResponse)
def login(
    requete: LoginRequest, demande: Request, db: Session = Depends(get_db)
) -> TokenResponse:
    origine = demande.client.host if demande.client else "inconnue"
    if not _limiteur_login.autorise(origine):
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Trop de tentatives de connexion, réessayez dans une minute",
            headers={"Retry-After": "60"},
        )

    employe = get_employe_avec_identifiant(db, requete.matricule)
    if employe is None or not employe["actif"]:
        verifier_password(requete.mot_de_passe, HASH_FACTICE)
        raise _ERREUR_IDENTIFIANTS

    verrouille_jusqu_a = employe["verrouille_jusqu_a"]
    if verrouille_jusqu_a is not None and verrouille_jusqu_a > datetime.now(timezone.utc):
        raise HTTPException(
            status.HTTP_423_LOCKED,
            detail=f"Compte verrouillé jusqu'à {verrouille_jusqu_a.isoformat()} (trop de tentatives échouées)",
        )

    if not verifier_password(requete.mot_de_passe, employe["mot_de_passe_hash"]):
        enregistrer_echec_connexion(
            db, employe["id_employe"],
            settings.verrouillage_max_tentatives, settings.verrouillage_duree_minutes,
        )
        db.commit()
        raise _ERREUR_IDENTIFIANTS

    enregistrer_connexion_reussie(db, employe["id_employe"])
    db.commit()
    token = creer_token_acces(employe["id_employe"], employe["role"])
    return TokenResponse(access_token=token)


@router.get("/me", response_model=EmployeConnecte)
def moi(utilisateur: EmployeConnecte = Depends(get_utilisateur_courant)) -> EmployeConnecte:
    """Identité du porteur du jeton. Le jeton lui-même ne contient que
    l'id et le rôle (cf. creer_token_acces) : cette route est la seule
    façon pour le front d'obtenir nom/prénom sans les faire voyager
    dans le JWT."""
    return utilisateur
