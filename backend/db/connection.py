"""Connexion PostgreSQL — engine SQLAlchemy réutilisable par FastAPI et par seed.py."""

import os

from dotenv import load_dotenv
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

load_dotenv()

DATABASE_URL = os.environ["DATABASE_URL"]

engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)


def get_db() -> Session:
    """Dependency FastAPI : une session par requête, fermée en fin de traitement."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
