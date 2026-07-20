from psycopg2.errors import UniqueViolation
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.audit.schemas import CheckpointOut, EntreeAuditOut, VerificationIntegriteOut
from app.audit.service import lister_entrees_audit, verifier_integrite_chaine
from app.auth.dependencies import exiger_role
from app.auth.schemas import EmployeConnecte
from app.core.config import settings
from db.connection import get_db
from securite.checkpoint import creer_checkpoint

router = APIRouter(prefix="/audit", tags=["audit"])


@router.get("", response_model=list[EntreeAuditOut])
def lister(
    # `limite` était un entier libre : une valeur énorme déversait tout le
    # journal d'un coup, une valeur négative faisait échouer le LIMIT côté
    # Postgres et remontait en 500.
    limite: int = Query(100, ge=1, le=1000),
    cible_table: str | None = Query(None, max_length=50),
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite")),
) -> list[EntreeAuditOut]:
    return [EntreeAuditOut(**e) for e in lister_entrees_audit(db, limite, cible_table)]


@router.get("/verifier-integrite", response_model=VerificationIntegriteOut)
def verifier(
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite")),
) -> VerificationIntegriteOut:
    return VerificationIntegriteOut(**verifier_integrite_chaine(db))


@router.post("/checkpoint", response_model=CheckpointOut)
def checkpoint(
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("admin_securite")),
) -> CheckpointOut:
    """Ancre le dernier hash du journal avec une signature PKI. Ferme le
    trou du hash chaining seul (contournable par un DBA) : la signature
    ne peut être forgée sans la clé privée de l'admin sécurité."""
    if not settings.pki_passphrase:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="PKI non configurée (pki_passphrase absente)")
    try:
        checkpoint = creer_checkpoint(
            db, settings.pki_cle_privee_path, settings.pki_cle_publique_path, settings.pki_passphrase
        )
    except ValueError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc))
    except DBAPIError as exc:
        db.rollback()
        if isinstance(exc.orig, UniqueViolation):
            raise HTTPException(status.HTTP_409_CONFLICT, detail="Cette entrée d'audit est déjà ancrée par un checkpoint")
        # fail securely : ni la trace, ni les détails de déchiffrement/signature ne sortent
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Erreur interne lors de la création du checkpoint")
    db.commit()
    return CheckpointOut(**checkpoint)
