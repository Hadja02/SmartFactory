#!/usr/bin/env bash

# Script de démarrage pour le projet Smart Factory
# Combine le démarrage de la base de données, la configuration et le lancement du Backend (FastAPI) et du Frontend (React)

# Quitter immédiatement si une commande intermédiaire échoue
set -e

# Couleurs pour l'affichage
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[0;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

echo -e "${BLUE}==================================================${NC}"
echo -e "${BLUE}          Démarrage de Smart Factory              ${NC}"
echo -e "${BLUE}==================================================${NC}"

# 1. Vérification des prérequis
echo -e "\n${YELLOW}[1/5] Vérification des prérequis...${NC}"

check_cmd() {
    if ! command -v "$1" &> /dev/null; then
        echo -e "${RED}Erreur: $1 n'est pas installé ou n'est pas dans le PATH.${NC}"
        exit 1
    fi
}

check_cmd docker
check_cmd python3
check_cmd npm

echo -e "${GREEN}✔ Prérequis OK (Docker, Python 3, Node/NPM)${NC}"

# 2. Démarrage de la base de données PostgreSQL
echo -e "\n${YELLOW}[2/5] Démarrage de PostgreSQL...${NC}"

# Déterminer la commande docker compose
if docker compose version &> /dev/null; then
    DOCKER_COMPOSE_CMD="docker compose"
elif docker-compose version &> /dev/null; then
    DOCKER_COMPOSE_CMD="docker-compose"
else
    DOCKER_COMPOSE_CMD=""
fi

if [ -n "$DOCKER_COMPOSE_CMD" ]; then
    echo -e "Démarrage via ${DOCKER_COMPOSE_CMD}..."
    $DOCKER_COMPOSE_CMD up -d db
else
    echo -e "${YELLOW}docker compose non trouvé, tentative avec docker run (fallback)...${NC}"
    if [ ! "$(docker ps -q -f name=smart_factory_pg)" ]; then
        if [ "$(docker ps -aq -f name=smart_factory_pg)" ]; then
            docker start smart_factory_pg
        else
            docker run -d --name smart_factory_pg \
              -e POSTGRES_DB=smart_factory \
              -e POSTGRES_USER=smart_factory_owner \
              -e POSTGRES_PASSWORD=dev_only_change_me \
              -p 5434:5432 \
              -v "$(pwd)/backend/db/schema.sql:/docker-entrypoint-initdb.d/01_schema.sql:ro" \
              -v "$(pwd)/backend/db/roles.sql:/docker-entrypoint-initdb.d/02_roles.sql:ro" \
              postgres:17-alpine
        fi
    fi
fi

# Attente que PostgreSQL soit prêt
echo -e "Attente que PostgreSQL sur le port 5434 soit prêt à accepter des connexions..."
for i in {1..30}; do
    if python3 -c "import socket; s = socket.socket(); s.settimeout(1); s.connect(('localhost', 5434))" &> /dev/null; then
        echo -e "${GREEN}✔ PostgreSQL est prêt !${NC}"
        break
    fi
    if [ "$i" -eq 30 ]; then
        echo -e "${RED}Erreur: PostgreSQL n'a pas démarré à temps sur le port 5434.${NC}"
        exit 1
    fi
    sleep 1
done

# 3. Configuration et préparation du Backend
echo -e "\n${YELLOW}[3/5] Configuration du Backend (Python/FastAPI)...${NC}"

# Création du venv si manquant
if [ ! -d "backend/.venv" ]; then
    echo -e "Création de l'environnement virtuel Python..."
    python3 -m venv backend/.venv
fi

# Activation de l'environnement virtuel
source backend/.venv/bin/activate

# Installation des dépendances
echo -e "Installation des dépendances Python..."
pip install --upgrade pip
pip install -r backend/requirements.txt

# Génération du .env du backend si manquant
if [ ! -f "backend/.env" ]; then
    echo -e "Génération de backend/.env..."
    cp backend/.env.example backend/.env
    # Adapter le port à 5434 (car docker-compose mappe 5434->5432)
    sed 's/localhost:5432/localhost:5434/g' backend/.env > backend/.env.tmp && mv backend/.env.tmp backend/.env
fi

# Ajouter SECRET_KEY si manquant dans backend/.env
if ! grep -q "SECRET_KEY" backend/.env; then
    GEN_SECRET_KEY=$(python3 -c "import secrets; print(secrets.token_hex(32))")
    echo "SECRET_KEY=${GEN_SECRET_KEY}" >> backend/.env
    echo "Génération d'une nouvelle SECRET_KEY dans backend/.env"
fi

# Ajouter ANTI_CLONAGE_CLE_MAITRE_HEX si manquant
if ! grep -q "ANTI_CLONAGE_CLE_MAITRE_HEX" backend/.env; then
    GEN_CLE_MAITRE=$(python3 -c "import secrets; print(secrets.token_hex(32))")
    echo "ANTI_CLONAGE_CLE_MAITRE_HEX=${GEN_CLE_MAITRE}" >> backend/.env
    echo "Génération d'une nouvelle ANTI_CLONAGE_CLE_MAITRE_HEX dans backend/.env"
fi

# Ajouter PKI_PASSPHRASE si manquant
if ! grep -q "PKI_PASSPHRASE" backend/.env; then
    GEN_PASSPHRASE=$(python3 -c "import secrets; print(secrets.token_urlsafe(16))")
    echo "PKI_PASSPHRASE=${GEN_PASSPHRASE}" >> backend/.env
    echo "Génération d'une nouvelle PKI_PASSPHRASE dans backend/.env"
fi

# Régénération des clés PKI d'ancrage d'audit si nécessaire (ou si nouvellement configurées)
# On les génère si elles n'existent pas ou si on veut s'assurer de leur cohérence avec la passphrase
if [ ! -f "backend/securite/artifacts/audit_prive.pem.enc" ] || [ ! -f "backend/securite/artifacts/audit_public.pem" ]; then
    echo -e "Génération des clés d'ancrage d'audit..."
    rm -f backend/securite/artifacts/audit_prive.pem.enc backend/securite/artifacts/audit_public.pem
    cd backend
    PKI_PASSPHRASE=$(grep "PKI_PASSPHRASE" .env | cut -d'=' -f2) python3 -m securite.provisionner_cles
    cd ..
fi

# Peupler la base de données si elle est vide
# On vérifie si la table 'employe' contient des données
DATABASE_URL=$(grep "DATABASE_URL" backend/.env | cut -d'=' -f2-)
export DATABASE_URL
echo -e "Vérification des données de la base de données..."
HAS_EMPLOYEES=$(python3 -c "
import os
from sqlalchemy import create_engine, text
engine = create_engine(os.environ['DATABASE_URL'])
try:
    with engine.connect() as conn:
        res = conn.execute(text('SELECT COUNT(*) FROM employe')).scalar()
        print(res)
except Exception as e:
    # Si la table n'existe pas encore (Postgres démarre tout juste l'initialisation du schéma)
    print(0)
")

if [ "$HAS_EMPLOYEES" -eq 0 ]; then
    echo -e "Base de données vide. Remplissage avec les données de test (seed)..."
    cd backend
    # seed.py doit tourner avec le rôle owner : le rôle applicatif
    # (smart_factory_app) n'a pas les droits INSERT sur `identifiant`
    # (provisioning volontairement manuel, cf. db/roles.sql)
    DATABASE_URL="postgresql+psycopg2://smart_factory_owner:dev_only_change_me@localhost:5434/smart_factory" python3 db/seed.py
    cd ..
else
    echo -e "La base de données contient déjà des données. Étape de seed ignorée."
fi

echo -e "${GREEN}✔ Backend configuré !${NC}"

# 4. Configuration et préparation du Frontend
echo -e "\n${YELLOW}[4/5] Configuration du Frontend (React/Vite)...${NC}"

# Génération du .env du dashboard si manquant
if [ ! -f "dashboard/.env" ]; then
    echo -e "Génération de dashboard/.env..."
    cp dashboard/.env.example dashboard/.env
fi

# Installation des dépendances du dashboard si node_modules est manquant
if [ ! -d "dashboard/node_modules" ]; then
    echo -e "Installation des dépendances npm pour le dashboard..."
    cd dashboard
    npm install
    cd ..
fi

echo -e "${GREEN}✔ Frontend configuré !${NC}"

# Desactiver le mode set -e temporairement pour permettre le démarrage des services en arrière-plan
set +e

# 5. Démarrage des serveurs
echo -e "\n${YELLOW}[5/5] Démarrage des serveurs API et Front-end...${NC}"

# Préparation de l'environnement pour le backend
export SECRET_KEY=$(grep "SECRET_KEY" backend/.env | cut -d'=' -f2)
export DATABASE_URL=$(grep "DATABASE_URL" backend/.env | cut -d'=' -f2-)
export PKI_PASSPHRASE=$(grep "PKI_PASSPHRASE" backend/.env | cut -d'=' -f2)
export ANTI_CLONAGE_CLE_MAITRE_HEX=$(grep "ANTI_CLONAGE_CLE_MAITRE_HEX" backend/.env | cut -d'=' -f2)

# Exporter aussi CLE_MAITRE pour le simulateur
export CLE_MAITRE=$ANTI_CLONAGE_CLE_MAITRE_HEX

# Lancement du backend dans un processus séparé
cd backend
uvicorn app.main:app --reload --port 8000 &
BACKEND_PID=$!
cd ..

# Lancement du frontend
cd dashboard
npm run dev &
FRONTEND_PID=$!
cd ..

# Gérer l'arrêt propre (Ctrl+C)
cleanup() {
    echo -e "\n${YELLOW}Arrêt des serveurs (PID backend: $BACKEND_PID, PID frontend: $FRONTEND_PID)...${NC}"
    kill $BACKEND_PID 2>/dev/null || true
    kill $FRONTEND_PID 2>/dev/null || true
    echo -e "${GREEN}✔ Serveurs arrêtés.${NC}"
    exit 0
}

trap cleanup SIGINT SIGTERM

echo -e "\n${GREEN}==================================================${NC}"
echo -e "${GREEN} Smart Factory est prêt !                         ${NC}"
echo -e " - API Backend : http://localhost:8000"
echo -e " - Console de supervision (Front) : http://localhost:5173"
echo -e "${GREEN} Appuyez sur Ctrl+C pour arrêter les serveurs.     ${NC}"
echo -e "${GREEN}==================================================${NC}\n"

# Attendre que les processus se terminent (garder le script actif)
wait $BACKEND_PID $FRONTEND_PID
