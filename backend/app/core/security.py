"""Hachage de mot de passe (bcrypt) et jetons JWT.

bcrypt utilisé directement, pas via passlib : passlib (non maintenu
depuis 2020) sonde un attribut que les versions récentes de bcrypt
(>=4.1) ont retiré, et plante silencieusement au premier hash."""

from datetime import datetime, timedelta, timezone

import bcrypt
import jwt

from app.core.config import settings


def hash_password(mot_de_passe: str) -> str:
    return bcrypt.hashpw(mot_de_passe.encode(), bcrypt.gensalt()).decode()


def verifier_password(mot_de_passe: str, mot_de_passe_hash: str) -> bool:
    return bcrypt.checkpw(mot_de_passe.encode(), mot_de_passe_hash.encode())


def creer_token_acces(id_employe: int, role: str) -> str:
    expiration = datetime.now(timezone.utc) + timedelta(minutes=settings.jwt_duree_minutes)
    payload = {"sub": str(id_employe), "role": role, "exp": expiration}
    return jwt.encode(payload, settings.secret_key, algorithm=settings.jwt_algorithme)


def decoder_token_acces(token: str) -> dict:
    """Lève jwt.InvalidTokenError (ou une sous-classe) si le token est invalide/expiré."""
    return jwt.decode(token, settings.secret_key, algorithms=[settings.jwt_algorithme])


# Hash de référence pour normaliser le temps de réponse quand un
# identifiant (matricule employé, terminal_id) n'existe pas : sans ça,
# une requête sur un identifiant inconnu répond plus vite (pas de
# bcrypt.checkpw) qu'une requête sur un identifiant existant, ce qui
# permet d'énumérer les identifiants valides par timing. Un seul hash
# partagé (auth/router.py + auth/dependencies.py) : calculé une fois,
# pas dupliqué mot pour mot à deux endroits.
HASH_FACTICE = hash_password("valeur-sans-importance-normalise-le-timing")
