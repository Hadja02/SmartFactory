from fastapi import Depends, Header, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jwt import InvalidTokenError
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.auth.schemas import EmployeConnecte, TerminalAuthentifie
from app.auth.service import get_terminal
from app.core.security import HASH_FACTICE, decoder_token_acces, verifier_password
from db.connection import get_db

_oauth2_scheme = OAuth2PasswordBearer(tokenUrl="auth/login")


def get_utilisateur_courant(
    token: str = Depends(_oauth2_scheme),
    db: Session = Depends(get_db),
) -> EmployeConnecte:
    erreur_auth = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Identifiants invalides ou expirés",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = decoder_token_acces(token)
    except InvalidTokenError:
        raise erreur_auth

    row = db.execute(
        text("SELECT id_employe, matricule, nom, prenom, role FROM employe WHERE id_employe = :id AND actif"),
        {"id": int(payload["sub"])},
    ).mappings().first()
    if row is None:
        raise erreur_auth
    return EmployeConnecte(**row)


def exiger_role(*roles_autorises: str):
    def verificateur(utilisateur: EmployeConnecte = Depends(get_utilisateur_courant)) -> EmployeConnecte:
        if utilisateur.role not in roles_autorises:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Rôle insuffisant pour cette action")
        return utilisateur
    return verificateur


# ---------------------------------------------------------------------
# Authentification des terminaux
# ---------------------------------------------------------------------

_ERREUR_TERMINAL = HTTPException(
    status.HTTP_401_UNAUTHORIZED, detail="Terminal non authentifié"
)


def terminal_authentifie(
    x_terminal_id: str = Header(..., description="Identifiant du terminal déclaré en base"),
    x_terminal_cle: str = Header(..., description="Clé d'API partagée du terminal"),
    db: Session = Depends(get_db),
) -> TerminalAuthentifie:
    """Authentifie le terminal appelant à partir de ses en-têtes.

    Les identifiants voyageaient auparavant dans le corps JSON, où ils
    finissent dans le moindre journal de requêtes et n'apparaissent pas
    comme schéma de sécurité. Un en-tête dédié les isole de la charge
    utile métier et laisse le corps décrire l'opération, rien d'autre.
    """
    terminal = get_terminal(db, x_terminal_id)

    if terminal is None or terminal["statut"] != "actif":
        # Comparer contre un hash de référence même quand le terminal
        # n'existe pas : sans ça, un identifiant inconnu répond plus vite
        # qu'un identifiant valide, ce qui permet de les énumérer.
        verifier_password(x_terminal_cle, HASH_FACTICE)
        raise _ERREUR_TERMINAL

    if not verifier_password(x_terminal_cle, terminal["cle_api_hash"]):
        raise _ERREUR_TERMINAL

    return TerminalAuthentifie(
        id_terminal=terminal["id_terminal"],
        type_terminal=terminal["type_terminal"],
        id_zone=terminal["id_zone"],
    )


def exiger_type_terminal(*types_autorises: str):
    """Restreint une opération aux types de terminaux qui la portent.

    La table `terminal` distingue lecteurs, terminaux de paiement et
    téléphones depuis le premier jour, mais aucune route ne le vérifiait :
    la clé d'un lecteur de porte suffisait à débiter une carte, et
    réciproquement. Une clé qui fuite ne compromet plus désormais que les
    opérations du matériel auquel elle appartient.
    """

    def verificateur(
        terminal: TerminalAuthentifie = Depends(terminal_authentifie),
    ) -> TerminalAuthentifie:
        if terminal.type_terminal not in types_autorises:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Un terminal de type '{terminal.type_terminal}' ne peut pas mener "
                    f"cette opération (types acceptés : {', '.join(types_autorises)})"
                ),
            )
        return terminal

    return verificateur


def zone_du_terminal(terminal: TerminalAuthentifie, id_zone_demandee: int | None) -> int:
    """Détermine la zone d'un badgeage.

    La zone venait du corps de la requête alors que la base sait à quelle
    zone chaque lecteur est rattaché : un terminal d'atelier pouvait donc
    journaliser un passage en salle serveurs. Elle est désormais lue sur
    le terminal, et le corps n'a plus voix au chapitre — sauf pour les
    terminaux mobiles, qui n'ont par définition pas de zone fixe.
    """
    if terminal.id_zone is not None:
        return terminal.id_zone

    if id_zone_demandee is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Ce terminal n'est rattaché à aucune zone : precisez id_zone",
        )
    return id_zone_demandee
