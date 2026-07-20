from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.acces.router import router as acces_router
from app.alertes.router import router as alertes_router
from app.audit.router import router as audit_router
from app.auth.router import router as auth_router
from app.cartes.router import router as cartes_router
from app.core.config import settings
from app.droits.router import router as droits_router
from app.employes.router import router as employes_router
from app.presence.router import router as presence_router
from app.transactions.router import router as transactions_router
from app.zones.router import router as zones_router
from db.connection import get_db

# La documentation interactive cartographie toute l'API — routes, schémas,
# codes d'erreur — à qui la demande, sans authentification. Utile en
# développement, offerte à un attaquant en production.
_docs = None if settings.en_production else "/docs"
_redoc = None if settings.en_production else "/redoc"
_openapi = None if settings.en_production else "/openapi.json"

app = FastAPI(
    title="Smart Factory API",
    docs_url=_docs,
    redoc_url=_redoc,
    openapi_url=_openapi,
)

# Sans ces en-têtes, aucun navigateur ne peut appeler l'API depuis une
# autre origine : le tableau de bord devait passer par un proxy de
# développement pour exister. La liste est explicite — jamais « * », qui
# interdirait de toute façon l'envoi d'identifiants.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.origines_autorisees,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Terminal-Id", "X-Terminal-Cle"],
)

app.include_router(auth_router)
app.include_router(cartes_router)
app.include_router(acces_router)
app.include_router(transactions_router)
app.include_router(alertes_router)
app.include_router(droits_router)
app.include_router(employes_router)
app.include_router(audit_router)
app.include_router(presence_router)
app.include_router(zones_router)


@app.get("/sante")
def sante(db: Session = Depends(get_db)) -> dict:
    """Health check pour orchestrateur : un 'ok' qui ne vérifie pas la
    dépendance critique (la DB) ne veut rien dire — un load balancer
    continuerait à router du trafic vers une instance qui ne peut plus
    servir aucune requête réelle."""
    db.execute(text("SELECT 1"))
    return {"statut": "ok"}
