# Smart Factory — Carte employé intelligente

Système de carte RFID/NFC combinant contrôle d'accès, monétique interne (paiement cantine) et détection de fraude par IA pour usine intelligente. Projet M1-SSI, ESP-UCAD.

Voir [`docs/Smart_Factory_Conception.docx`](docs/Smart_Factory_Conception.docx) et [`docs/diagrammes/`](docs/diagrammes/) pour la conception détaillée (architecture, MCD, cas d'usage, séquence). **[`docs/RAPPORT_TECHNIQUE.md`](docs/RAPPORT_TECHNIQUE.md)** résume ce qui est implémenté, l'état d'avancement par couche, les décisions qui s'écartent de la conception d'origine (et pourquoi), et la démarche de sécurité (audits indépendants, bugs trouvés/corrigés) — à lire en premier pour prendre en main le projet.

## Stack

- Backend : Python / FastAPI (monolithe modulaire — `backend/{app,db,ia,securite}`)
- Base de données : PostgreSQL 17
- IA : scikit-learn (Isolation Forest)
- Dashboard : React + Vite + TypeScript + Tailwind (`dashboard/`, voir son propre README pour le détail)

## Démarrage rapide

Pour lancer l'intégralité du projet (base de données Postgres, backend FastAPI, et dashboard React) en une seule commande avec configuration automatique de l'environnement, exécutez le script de démarrage à la racine :

```bash
./start.sh
```

Ce script effectue automatiquement les opérations suivantes :
1. Vérification des prérequis (`docker`, `python3`, `npm`).
2. Démarrage de PostgreSQL (via `docker compose` ou `docker run` en cas de repli) et attente de disponibilité.
3. Création de l'environnement virtuel Python, installation des dépendances du backend, configuration du fichier `.env` avec des clés générées aléatoirement (`SECRET_KEY`, `ANTI_CLONAGE_CLE_MAITRE_HEX`, `PKI_PASSPHRASE`).
4. Provisionnement des clés PKI d'ancrage d'audit et peuplement initial de la base de données avec les données de test (seeding).
5. Installation des dépendances du Dashboard React et copie de sa configuration `.env`.
6. Lancement de l'API FastAPI (`http://localhost:8000`) et de la console React (`http://localhost:5173`) en arrière-plan.

## Démarrage manuel — base de données


`docker-compose up -d db` est prévu (`docker-compose.yml`), mais `docker-compose` v1 (Python) plante sur les images Postgres récentes avec certains moteurs Docker. Si `docker-compose up` échoue avec `KeyError: 'ContainerConfig'`, contourner avec :

```bash
docker run -d --name smart_factory_pg \
  -e POSTGRES_DB=smart_factory \
  -e POSTGRES_USER=smart_factory_owner \
  -e POSTGRES_PASSWORD=dev_only_change_me \
  -p 5434:5432 \
  -v $(pwd)/backend/db/schema.sql:/docker-entrypoint-initdb.d/01_schema.sql:ro \
  -v $(pwd)/backend/db/roles.sql:/docker-entrypoint-initdb.d/02_roles.sql:ro \
  postgres:17-alpine
```

Puis :

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # ajuster DATABASE_URL si le port/mot de passe diffèrent

python db/seed.py                 # données de test (mot de passe dev pour tous les comptes : ChangeMoi123!)
python db/test_contraintes.py     # vérifie les contraintes de sécurité/intégrité (rôle owner requis)

python -m ia.generer_dataset_entrainement   # dataset synthétique volumineux (25 employés, ~90 jours) pour l'IA
python -m ia.entrainer_modele                # entraîne + évalue Isolation Forest (paiement, accès), écrit backend/ia/artifacts/
```

### Comptes de test (`seed.py`)

Même mot de passe pour tous : `ChangeMoi123!`.

| Matricule | Nom | Rôle | Ce qu'il voit (API et dashboard) |
|---|---|---|---|
| `EMP001` | Awa Diop | `employe` | Son espace personnel uniquement — carte, solde, pointages |
| `EMP002` | Moussa Ndiaye | `superviseur` | Accès, présence, personnel, cartes, monétique, alertes |
| `EMP003` | Khady Fall | `admin_securite` | Tout, dont journal d'audit et paramètres de sécurité |
| `EMP004` | Ibrahima Sow | `employe` | Son espace personnel uniquement |

## Démarrage — API

Python 3.10 ou plus récent (les annotations `X | None` du code sont évaluées à l'exécution).

```bash
cd backend
export SECRET_KEY="$(openssl rand -hex 32)"   # obligatoire, >= 32 octets (rejeté sinon)
export DATABASE_URL="postgresql+psycopg2://smart_factory_app:...@localhost:5434/smart_factory"

uvicorn app.main:app --reload    # API sur http://localhost:8000
pytest                            # tests (app/tests/, securite/tests/)
```

> La campagne de tests suppose une base fraîchement semée : elle écrit
> (révocations, droits, pointages, références d'idempotence) sans se
> remettre à zéro. Rejouer `python db/seed.py` avant chaque `pytest`.

### Réglages d'environnement

| Variable | Défaut | Rôle |
|---|---|---|
| `SECRET_KEY` | — | Signature des JWT, 32 octets minimum |
| `DATABASE_URL` | — | Connexion PostgreSQL |
| `ENVIRONNEMENT` | `developpement` | `production` ferme `/docs`, `/redoc` et `/openapi.json` |
| `CORS_ORIGINES` | `http://localhost:5173,…` | Origines autorisées à appeler l'API depuis un navigateur |
| `LIMITE_LOGIN_PAR_MINUTE` | `10` | Tentatives de connexion par origine |
| `LIMITE_DEFI_PAR_MINUTE` | `60` | Défis anti-clonage par terminal |
| `MONTANT_MAX` | `1000000` | Plafond d'un mouvement monétique unitaire |
| `PKI_PASSPHRASE` | — | Déchiffre la clé privée d'ancrage d'audit |
| `ANTI_CLONAGE_CLE_MAITRE_HEX` | — | Clé maître dont dérivent les clés de carte |

### Routes

Les terminaux s'authentifient par les en-têtes `X-Terminal-Id` et `X-Terminal-Cle` ;
les comptes humains par `Authorization: Bearer <JWT>`.

| Route | Authentification |
|---|---|
| `GET /sante` | aucune |
| `POST /auth/login` | aucune (limitée par origine) |
| `POST /acces/defi` | terminal |
| `POST /acces` (badgeage) | terminal — lecteur uniquement |
| `GET /acces` (journal) | encadrement |
| `POST /transactions` (débit) | terminal de paiement + preuve anti-clonage |
| `POST /transactions/rechargement` (crédit) | terminal de paiement **et** encadrement |
| `GET /transactions/moi` · `GET /cartes/moi` · `GET /presence/moi` | tout compte |
| `POST /presence/badger` | terminal — lecteur uniquement |
| `GET /zones` | tout compte |
| `GET /cartes` · `POST /cartes/{id}/revoquer` | encadrement / `admin_securite` |
| `GET /droits` · `POST /droits` · `DELETE /droits/{id}` | encadrement |
| `GET /alertes` · `PATCH /alertes/{id}` | encadrement / `admin_securite` |
| `GET /audit` · `/verifier-integrite` · `POST /checkpoint` | `admin_securite` |

Trois principes structurent ces contrôles :

- **Le matériel ne fait que ce que son type porte.** Une clé de lecteur de porte
  n'encaisse pas, une clé de terminal de paiement n'ouvre pas de porte.
- **La zone vient de l'inscription du terminal, jamais de la requête.** Un lecteur
  d'atelier ne peut pas journaliser un passage en salle serveurs.
- **Créer de la monnaie suppose un humain.** Le crédit a sa route, exige un compte
  d'encadrement en plus du terminal, et laisse une trace nominative dans l'audit.

### PKI (ancrage du journal d'audit)

`POST /audit/checkpoint` a besoin d'une paire de clés — à générer une fois :

```bash
export PKI_PASSPHRASE="choisis-une-vraie-passphrase"   # protège la clé privée au repos
python -m securite.provisionner_cles                    # écrit backend/securite/artifacts/ (gitignored)
```

`PKI_PASSPHRASE` doit être définie dans l'environnement de l'API (même valeur qu'au provisionnement) pour que `/audit/checkpoint` fonctionne — sinon 503.

### Anti-clonage (défi-réponse)

Badger, payer et pointer exigent tous une preuve cryptographique — `POST /acces/defi`
puis réponse HMAC — et non le seul UID. Une carte dont on a copié l'UID sans la clé
maître ne fait donc rien du tout : ni ouvrir une porte, ni régler un repas, ni pointer.

```bash
export ANTI_CLONAGE_CLE_MAITRE_HEX="$(openssl rand -hex 32)"   # côté API, sinon 503
```

### Simulateur de carte (`carte/`)

```bash
cd carte
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

export API_URL=http://localhost:8000
export CLE_MAITRE=<même valeur que ANTI_CLONAGE_CLE_MAITRE_HEX>   # simulateur only, jamais côté API réelle

python simulateur.py badger  --uid <uid> --terminal RFID-ATELIER-01 --cle TerminalSecret123!
python simulateur.py pointer --uid <uid> --terminal RFID-ATELIER-01 --cle TerminalSecret123!
python simulateur.py payer   --uid <uid> --montant 500.00 --terminal TPE-CANTINE-01 --cle TerminalSecret123!

# Les deux contre-épreuves : UID copié, clé maître inconnue -> 401 attendu
python simulateur.py cloner      --uid <uid> --terminal RFID-ATELIER-01 --cle TerminalSecret123!
python simulateur.py payer-clone --uid <uid> --montant 500.00 --terminal TPE-CANTINE-01 --cle TerminalSecret123!

# Crédit : la clé du terminal ne suffit pas, il faut un compte d'encadrement
python simulateur.py recharger --uid <uid> --montant 5000.00 --terminal TPE-CANTINE-01 \
    --cle TerminalSecret123! --matricule EMP003 --mot-de-passe ChangeMoi123!
```

La zone n'est plus un paramètre : le serveur la lit sur l'inscription du terminal.

## Dashboard (`dashboard/`)

Console de supervision React/Vite/TypeScript/Tailwind — voir [`dashboard/README.md`](dashboard/README.md) pour le détail (commandes, structure, pages). Démarrage rapide :

```bash
cd dashboard
npm install
npm run dev      # http://localhost:5173
```

## Structure

```
backend/
├── app/
│   ├── core/         config globale, primitives crypto, limitation de débit
│   ├── auth/          login, JWT, RBAC, auth terminal (router+schemas+service+dependencies)
│   ├── cartes/          révocation, consultation solde (router+schemas+service)
│   ├── acces/            badgeage + défi-réponse anti-clonage (router+schemas+service)
│   ├── transactions/       paiement, rechargement, idempotence (router+schemas+service)
│   ├── alertes/            alertes IA — lecture/traitement, pas encore de vrai scoring (router+schemas+service)
│   ├── droits/              accès temporaire, superviseur (router+schemas+service)
│   ├── presence/             badgeage bâtiment (router+schemas+service)
│   ├── zones/                  référentiel des zones d'accès (router+schemas+service)
│   ├── audit/                journalaudit + ancrage PKI (router+schemas+service, transversal)
│   └── tests/                  suite pytest, un fichier par domaine
├── db/          schéma SQL (10 tables), rôles, connexion, seed, tests de contraintes
├── securite/    AES-256-GCM (clés au repos), PKI Ed25519 (ancrage audit), anti-clonage HMAC
└── ia/          dataset synthétique, features, entraînement/éval Isolation Forest (backend/ia/artifacts/, gitignoré)
carte/            simulateur CLI Digital Twin + défi-réponse anti-clonage réel — voir docs/RAPPORT_TECHNIQUE.md
dashboard/        console de supervision React/Vite/Tailwind — voir dashboard/README.md
docs/             document de conception, diagrammes, RAPPORT_TECHNIQUE.md
```

Structure par domaine métier (pas par type technique) : convention confirmée sur les repos FastAPI de référence (zhanymkanov/fastapi-best-practices, inspiré Netflix Dispatch) — un dossier `routers/`+`schemas/`+`repositories/` globaux ne scale pas au-delà de 2-3 domaines.
