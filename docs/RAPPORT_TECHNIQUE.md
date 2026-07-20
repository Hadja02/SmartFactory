# Smart Factory — Rapport technique

Document pour toute personne qui reprend ou évalue ce projet (coéquipier, correcteur, futur soi-même dans 6 mois). Explique ce qui a été construit, pourquoi, et avec quelle rigueur — pas juste "comment lancer" (ça, c'est le [`README.md`](../README.md)).

## Résumé

Backend complet (PostgreSQL + FastAPI) du système de carte employé "Smart Factory" : contrôle d'accès physique, monétique interne, audit inviolable, PKI, simulateur de carte avec anti-clonage réel, détection de fraude par IA branchée en direct sur les transactions et badgeages, et un tableau de bord React connecté à l'API réelle. Tous les changements testés contre un vrai Postgres avec le rôle applicatif réel (pas un compte superutilisateur) ; une bonne partie corrigent des bugs trouvés par audit (agents indépendants ou tests bout-en-bout) — pas juste écrits puis oubliés.

## État d'avancement par couche

| Couche (doc de conception) | État | Détail |
|---|---|---|
| Carte + terminaux | Simulé (Digital Twin) | `carte/` — CLI, défi-réponse anti-clonage réel |
| Backend + monétique | Fait | `backend/db/` + `backend/app/` — 10 domaines, 100 tests |
| Cybersécurité | Fait | `backend/securite/` — PKI, AES, anti-clonage |
| Intelligence artificielle | Fait | `backend/ia/` — dataset synthétique, Isolation Forest entraîné/évalué, **scoring branché en live** (`ia/scorer.py`) sur paiement et badgeage |
| Tableau de bord | Fait | `dashboard/` — React/Vite/TypeScript, branché sur l'API réelle (pas seulement un mode démo) |

## Architecture backend

```
backend/
├── app/            API FastAPI, découpage par domaine métier (pas par type technique)
│   ├── core/        config globale, primitives crypto (hash, JWT), rate-limiting
│   ├── auth/         login JWT, RBAC, auth terminal
│   ├── employes/      annuaire du personnel (encadrement)
│   ├── cartes/         émission, révocation, consultation solde
│   ├── acces/           badgeage + défi-réponse anti-clonage + scoring IA live
│   ├── transactions/     paiement, rechargement, idempotence + scoring IA live
│   ├── alertes/           alertes IA — lecture/traitement, alimentées par ia/scorer.py
│   ├── droits/             accès temporaire (superviseur)
│   ├── presence/            badgeage bâtiment, vue globale encadrement
│   ├── zones/                référentiel des zones d'accès
│   ├── audit/                 lecture + vérification d'intégrité + ancrage PKI
│   └── tests/                  100 tests pytest, un fichier par domaine
├── db/             schéma SQL (10 tables), rôles, seed, tests de contraintes
├── securite/       PKI (Ed25519), AES-256-GCM, anti-clonage HMAC
└── ia/             features.py (partagé entraînement/scoring), generer_dataset_entrainement.py,
                    entrainer_modele.py, scorer.py (scoring live), artifacts/ (modèles .joblib, inclus dans le repo)
carte/              simulateur CLI — appelle l'API comme un vrai lecteur
dashboard/          console de supervision React/Vite/TypeScript, branchée sur l'API réelle
```

Convention de découpage par domaine (pas `routers/`+`schemas/`+`repositories/` globaux) vérifiée sur les repos FastAPI de référence avant d'être adoptée — un dossier global par type technique ne scale pas au-delà de 2-3 domaines.

## Modèle de données — écarts vs le MCD d'origine

Le document de conception fournit un MCD à 8 entités. Le schéma implémenté en a 10 (+2 : `identifiant`, `terminal`), et plusieurs relations diffèrent du MCD source — chaque écart est justifié en commentaire dans `schema.sql` et dans `architecture.md`. Les plus significatifs :

- **`droitacces`** (table entière) ajoutée : le MCD source n'a nulle part où porter le cas d'usage "accès temporaire", pourtant explicitement demandé.
- **`carte`↔`employe`** : 1-N historique (pas 1-1 comme le MCD) — une carte révoquée doit pouvoir être remplacée sans perdre l'historique.
- **`journalaudit`** : hash chaining (`hash_precedent`/`hash_courant`) au lieu du HMAC simple du MCD, avec ancrage PKI externe (`journalaudit_checkpoint`) — un HMAC seul ne survit pas à un DBA qui contourne le trigger d'immutabilité.
- **`alerteia`** : reliée à `transaction` OU `accesjournal` (XOR), pas seulement `transaction` comme le MCD — le scénario de fraude documenté (badgeage hors horaires) ne passe pas par une transaction.

## Cas d'usage du doc de conception → endpoint

| Acteur | Cas d'usage | Endpoint | Fait ? |
|---|---|---|---|
| Employé | Badger à l'entrée d'une zone | `POST /acces` | Oui |
| Employé | Payer à la cantine | `POST /transactions` | Oui |
| Employé | Consulter solde et historique | `GET /cartes/moi`, `GET /transactions/moi` | Oui |
| Superviseur | Accorder un accès temporaire | `POST /droits` | Oui |
| Superviseur | Consulter tableau de bord RH | `GET /employes`, `GET /presence`, `GET /transactions` | Oui (`dashboard/`, branché sur ces vues globales) |
| Admin sécurité | Gérer les alertes de fraude | `GET/PATCH /alertes` | Oui — alertes réellement produites par le modèle, pas figées |
| Admin sécurité | Auditer les journaux | `GET /audit`, `GET /audit/verifier-integrite` | Oui |
| Admin sécurité | Révoquer une carte compromise | `POST /cartes/{id}/revoquer` | Oui |
| Admin/Superviseur | Émettre une carte | `POST /cartes` | Oui — UID + clé diversifiée générés côté serveur |
| Moteur IA (système) | Détecter une anomalie | `ia/scorer.py`, appelé depuis `/transactions` et `/acces` | Oui — score calculé en direct par le modèle entraîné, alerte insérée si anormal |

## Référence API complète

| Méthode | Route | Authentification | Rôle | Fait |
|---|---|---|---|---|
| GET | `/sante` | Aucune | — | Health check, vérifie la DB |
| POST | `/auth/login` | Aucune | — | Matricule + mot de passe → JWT |
| GET | `/acces/defi` | Aucune (terminal) | — | Génère un défi anti-clonage (usage unique, 30s) |
| POST | `/acces` | `cle_api` terminal | — | Badgeage — nécessite `reponse_defi` valide, déclenche `ia/scorer.py` après commit |
| GET | `/acces` | JWT | encadrement | Journal des passages, filtrable par zone/résultat |
| POST | `/transactions` | `cle_api` terminal | — | Paiement, idempotent, déclenche `ia/scorer.py` après commit |
| POST | `/transactions/rechargement` | `cle_api` terminal + JWT | encadrement | Crédit — *non* scoré par l'IA (scope actuel : paiement uniquement) |
| GET | `/transactions/moi` | JWT | tout employé | Historique de paiement personnel |
| GET | `/transactions` | JWT | encadrement | Vue globale de la monétique, tous porteurs |
| GET | `/cartes/moi` | JWT | tout employé | Solde et statut de sa propre carte |
| GET | `/cartes` | JWT | encadrement | Parc de cartes et porteurs |
| POST | `/cartes` | JWT | `superviseur`, `admin_securite` | Émet une carte (UID + clé diversifiée générés côté serveur) |
| POST | `/cartes/{id}/revoquer` | JWT | `admin_securite` | Révoque une carte (vol/perte/compromission) |
| GET | `/employes` | JWT | encadrement | Annuaire du personnel |
| GET | `/zones` | JWT | tout employé | Référentiel des zones |
| POST | `/droits` | JWT | `superviseur`, `admin_securite` | Accorde un accès temporaire (borné à ses propres droits pour un superviseur) |
| GET | `/presence/moi` | JWT | tout employé | Historique de présence bâtiment |
| GET | `/presence` | JWT | encadrement | Vue globale des pointages, filtrable par jour |
| POST | `/presence/badger` | JWT | tout employé | Toggle entrée/sortie bâtiment |
| GET | `/alertes` | JWT | `admin_securite`, `superviseur` | Liste des alertes IA (réellement produites par `ia/scorer.py`) |
| PATCH | `/alertes/{id}` | JWT | `admin_securite` | Traite une alerte (statut, audité) |
| GET | `/audit` | JWT | `admin_securite` | Lecture du journal d'audit |
| GET | `/audit/verifier-integrite` | JWT | `admin_securite` | Rejoue toute la chaîne de hash, détecte une falsification |
| POST | `/audit/checkpoint` | JWT | `admin_securite` | Ancre et signe (PKI) le dernier hash du journal |

## Modèle de données — les 10 tables

| Table | Rôle | Point notable |
|---|---|---|
| `employe` | Identité, poste, rôle (employe/superviseur/admin_securite) | — |
| `identifiant` | Credentials de connexion | Séparée d'`employe` à dessein (une fuite de requête sur `employe`, lue par beaucoup de code, n'expose jamais le hash) |
| `carte` | Badge RFID/NFC + porte-monnaie | `type_carte` restreint à MIFARE DESFire EV3/HCE (Classic exclu, cassé depuis 2007) |
| `zoneacces` | Zone physique + niveau de sécurité | — |
| `droitacces` | Droits d'accès temporaires/permanents | Ajoutée au MCD source, absente à l'origine |
| `presence` | Badgeage entrée/sortie bâtiment | Une seule session ouverte à la fois (index unique partiel) |
| `transaction` | Paiements/rechargements | `reference_idempotence` UNIQUE — un retry réseau ne double-charge jamais |
| `accesjournal` | Journal de badgeage par zone | Anti-passback (verrou transactionnel), un seul sens consécutif |
| `terminal` | Registre des devices autorisés | `cle_api_hash` — sans lui, n'importe qui pouvait usurper un terminal |
| `alerteia` | Alertes du moteur IA | XOR `transaction`/`accesjournal` (jamais les deux, jamais aucun) |
| `journalaudit` | Trace inviolable des actions sensibles | Hash chaining, append-only (trigger + REVOKE) |
| `journalaudit_checkpoint` | Ancrage PKI périodique | Ferme le trou "DBA contourne le trigger" |

## Sécurité — ce qui a été mis en place, et comment vérifié

Pas de confiance aveugle dans le code écrit une fois. Trois passes d'audit indépendant (agents `security-reviewer`/`database-reviewer`/`python-reviewer`, sans connaissance du code au-delà de ce qui leur est donné à lire) ont trouvé et fait corriger des bugs réels — pas des remarques de style.

**Escalade de privilèges sur `POST /droits`.** Avant fix : `exiger_role("superviseur", "admin_securite")` était la seule barrière — un superviseur pouvait accorder à n'importe qui l'accès à n'importe quelle zone, y compris niveau 5 (salle serveurs), sans avoir lui-même ce droit. Pire : le test écrit avant l'audit validait explicitement ce comportement comme correct (`test_superviseur_accorde_acces_temporaire` accordait l'accès à la salle serveurs et attendait `200`). Exploit concret : un superviseur compromis ou malveillant s'octroie le datacenter sans jamais passer par `admin_securite`. Fix : `a_droit_actif()` vérifie que le superviseur a lui-même un droit actif sur la zone qu'il délègue ; `admin_securite` n'est pas borné (il peut déjà tout auditer/révoquer). Le test a été réécrit pour couvrir le cas positif ET le rejet.

**`roles.sql` cassé pour de vrai.** Le rôle applicatif `smart_factory_app` n'avait aucun `GRANT` sur `identifiant`/`terminal` — ces deux tables ont été ajoutées au schéma bien après la création de `roles.sql` (couche auth), sans que les permissions suivent. Concrètement : le login (lecture de `mot_de_passe_hash`) et l'authentification terminal (lecture de `cle_api_hash`) étaient **impossibles** avec ce rôle. Masqué toute la session parce que chaque vérification tournait avec `smart_factory_owner` (le compte superutilisateur Postgres), jamais avec le rôle applicatif réel — un piège classique : les tests passaient, l'application n'aurait pas fonctionné. Fix : `GRANT SELECT, UPDATE` sur `identifiant`, `GRANT SELECT` sur `terminal`. Vérifié en relançant les 45 tests avec `DATABASE_URL` pointant sur `smart_factory_app` — première fois de la session que ça tournait avec les vraies permissions restreintes.

**Race condition sur l'anti-passback.** `verifier_autorisation_acces()` lisait le dernier badgeage autorisé (`SELECT ... ORDER BY horodatage DESC LIMIT 1`) sans verrou. Deux badgeages simultanés sur la même carte+zone pouvaient tous les deux lire "aucune entrée précédente" avant que l'un des deux ne committe, et être acceptés tous les deux — exactement le scénario (badge partagé, talonnage) que l'anti-passback existe pour empêcher. Fix : `pg_advisory_xact_lock` scopé carte+zone en tout début de trigger, qui sérialise les tentatives concurrentes sur le même couple sans bloquer les autres cartes. Le même trou existait dans `presence/service.py` (trouvé lors d'un audit ciblé ultérieur) et corrigé de la même façon.

**`journalaudit_checkpoint` acceptait n'importe quel hash.** Rien ne validait qu'un checkpoint inséré correspondait réellement à `journalaudit.hash_courant` à l'`id_audit` visé — une signature PKI parfaitement valide sur un hash inventé aurait été indiscernable d'une vraie preuve d'intégrité. Fix : trigger `BEFORE INSERT` qui recompare et rejette toute incohérence.

**Hash chaining incomplet.** `calculer_hash()` ne couvrait que `id_acteur|type_acteur|action|cible_table|id_cible|hash_precedent` — les colonnes `donnees_avant`/`donnees_apres` (où vit le contenu réellement sensible : motif de révocation, ancien/nouveau statut) étaient hors du hash. Un DBA qui contourne le trigger d'immutabilité (limite déjà connue, documentée) pouvait donc réécrire ces deux colonnes sans jamais casser `verifier_integrite_chaine()`. Fix : inclus dans le hash, avec canonicalisation (`json.dumps(..., sort_keys=True)`) — Postgres `jsonb` réordonne les clés en stockage, donc sans forme canonique la vérification aurait cassé sur du réordonnancement, pas sur une vraie falsification.

**Choix cryptographiques datés.** RSA-2048/PSS et PBKDF2 (600k itérations) fonctionnaient, mais la recherche 2026 pointe Ed25519 (FIPS 186-5, signatures plus courtes, pas de padding à sécuriser) et Argon2id (résistant aux attaques GPU/ASIC via son coût mémoire, PBKDF2 réservé aux contraintes FIPS-140) comme références actuelles. Remplacés, avec des paramètres Argon2id au-dessus du minimum OWASP (64 Mio, 3 itérations, parallélisme 4) puisque cette dérivation protège une clé privée à haute valeur, pas un mot de passe à haute fréquence.

**Anti-clonage jamais branché en live.** Le module `securite/anti_clonage.py` (défi-réponse HMAC) existait, testé, mais aucun endpoint ne l'utilisait — `/acces` prenait l'UID directement, zéro preuve cryptographique. Fix : `GET /acces/defi` + `POST /acces` avec `reponse_defi` obligatoire, vérifiée avant tout le reste (droits, statut, anti-passback). Démontré en conditions réelles : un vrai serveur `uvicorn`, le simulateur `carte/simulateur.py badger` (carte légitime) → `200 autorisé` ; `carte/simulateur.py cloner` (UID copié, clé maître inconnue) → `401 rejeté`.

Chaque fix listé ci-dessus a été **vérifié en conditions réelles** après correction (nouveau conteneur Postgres, seed, suite de tests complète), jamais seulement relu ou supposé correct.

## Intelligence artificielle — dataset, features, résultats

`backend/ia/` génère un dataset synthétique volumineux, entraîne un Isolation Forest par source d'anomalie (paiement, accès) et évalue contre des anomalies injectées connues — pas de vrai historique de fraude disponible pour un projet étudiant, donc le dataset est fabriqué avec un narratif statistique explicite plutôt qu'à la main (seed.py ne fournit que 4 transactions/2 badgeages, insuffisant pour qu'un modèle apprenne quoi que ce soit).

**`generer_dataset_entrainement.py`** crée 25 employés/cartes synthétiques (`SYN-EMP-*`, séparés du narratif de démo) et simule ~90 jours ouvrés : badgeages et paiements réalistes en respectant tous les triggers DB existants (anti-passback, calcul de solde, contrôle `droitacces` — testé contre un vrai Postgres, pas simulé en Python). Injecte 3 types d'anomalies étiquetées séparément (`data/labels_entrainement.json`, gitignoré) : horaire de badgeage inhabituel, tentative de zone interdite, paiement au montant extrême.

**`entrainer_modele.py`** n'entraîne le modèle accès que sur les badgeages `resultat='autorise'` : un refus est déjà expliqué de façon déterministe par le trigger DB (droit manquant, anti-passback) — l'IA sert à repérer l'anormal statistique parmi ce qui est déjà autorisé, pas à réinventer une règle déjà appliquée. Features conçues pour rester robustes à leur propre signal : médiane + MAD (median absolute deviation) plutôt que moyenne/écart-type pour la ligne de base par carte — la moyenne est elle-même tirée par l'anomalie qu'on cherche à détecter (effet de dilution/« swamping » connu en détection d'outliers), la médiane a un point de rupture bien plus élevé.

**Résultats mesurés, avec la limite qui va avec.** En validation in-sample (même jeu pour entraîner et noter), les deux modèles atteignent recall 1.00. Mais la contamination (hyperparamètre dominant, largement devant le choix des features) a été choisie par grid search maximisant le F1 sur ces mêmes labels — un vrai split temporel train/test (70 premiers jours / 20 derniers, contamination figée, jamais retunée sur le test) donne des chiffres plus honnêtes :

| Modèle | In-sample | Holdout temporel réel |
|---|---|---|
| Paiement | precision 0.82 / recall 1.00 / f1 0.90 | precision 0.73 / recall 1.00 / f1 0.84 |
| Accès | precision 0.96 / recall 1.00 / f1 0.98 | precision 1.00 / recall 0.86 / f1 0.92 |

Dégradation réelle mais modérée — le modèle généralise, sans être aussi parfait que le in-sample le suggérait. Échantillon de test petit (8 et 14 anomalies), donc ces pourcentages ont une marge large : indicatifs d'une tendance, pas une mesure de précision fine.

**`scorer.py` — le scoring en conditions réelles.** Charge les deux modèles sérialisés (`artifacts/*.joblib`, inclus dans le repo) et se branche directement dans `POST /transactions` (paiement) et `POST /acces` (badgeage `resultat='autorise'`) : chaque événement validé est scoré juste après son `commit`, et une ligne est insérée dans `alerteia` si le modèle le juge anormal (`predict() == -1`). Best-effort par construction — encapsulé dans un `try/except` séparé avec son propre `commit`/`rollback` : un modèle absent, un fichier `.joblib` corrompu ou une erreur de scoring ne font jamais échouer la transaction ou le badgeage eux-mêmes, l'IA reste une couche de surveillance, pas une condition métier.

Vérifié en conditions réelles, pas seulement en test unitaire : un paiement représentant une grosse part du solde d'une carte (via `carte/simulateur.py payer`) a déclenché une alerte `anomalie_paiement` avec un score calculé par le modèle (pas une valeur figée) ; un badgeage normal n'en a déclenché aucune (pas de faux positif) ; un badgeage nocturne (horodatage inséré directement pour simuler l'heure, protocole anti-clonage réel conservé) a déclenché une alerte `anomalie_acces`.

**Ce qui reste limité, honnêtement** :
- **Les rechargements/remboursements ne sont jamais scorés** — `scorer.py` ne traite que `type_transaction='paiement'`, par construction (le modèle n'a été entraîné que sur des paiements). Un rechargement suspect ne déclenche aucune alerte IA aujourd'hui.
- La contamination (`CONTAMINATION_PAIEMENT`, `CONTAMINATION_ACCES` dans `entrainer_modele.py`) reste calée sur un taux d'anomalies qu'on connaît seulement parce qu'on l'a injecté soi-même — en production le vrai taux de fraude est inconnu et devra être retuné contre la capacité réelle de l'équipe sécurité à traiter des alertes, pas contre une vérité mesurable à l'avance.
- Cas de démarrage à froid non testé : une carte avec 0 ou 1 paiement dans son historique n'a pas de médiane/MAD significative — le code a un garde-fou (`mad_sur = 1.0` si MAD proche de 0) mais le comportement réel sur très peu de données n'a pas été mesuré.

## Ce qui n'est PAS fait, et pourquoi (différé, pas oublié)

Chaque point suivant est documenté avec sa raison dans `architecture.md` — listés ici pour visibilité :

- **RLS (Row-Level Security)** — nécessite une couche d'auth pour savoir qui fait la requête, existe maintenant ; RLS elle-même reste à activer sur `transaction`/`presence`/`accesjournal`.
- **Rate-limiting IP sur `/auth/login`** — le verrouillage actuel est par compte, pas par source.
- **Logging applicatif structuré** — `journalaudit` trace les actions métier, pas les tentatives d'intrusion sous le seuil de verrouillage.
- **Alembic (migrations)** — `schema.sql` ne s'applique qu'au premier démarrage du conteneur.
- **Provisioning employé via API** — `POST /cartes` existe (émission), mais aucune route ne crée un employé : `seed.py` (superutilisateur) reste le seul moyen d'en ajouter un.
- **Révocation JWT** — un token volé reste valide jusqu'à expiration naturelle (1h).
- **Mapping d'erreurs Postgres unifié** — chaque domaine gère les contraintes DB à sa façon (fonctionnel, pas élégant).
- **Suspendre une carte** — le dashboard a un bouton "Suspendre" (statut `suspendue` existe en base), mais aucune route backend ne l'implémente ; le bouton n'agit que sur le store local du dashboard (mock), rien de persisté.

## Dashboard (`dashboard/`) — ce qui est réel, ce qui reste mock

Le dashboard a deux sources de données qui coexistent dans le même écran, et il faut savoir laquelle on regarde :

- **Store local (Zustand, `useStore.ts`)** — un jeu de données synthétique généré par `data/seed.ts`, utilisé pour le mode démo ("explorer sans serveur") et par les colonnes/actions que l'API ne couvre pas encore (plafond journalier, niveau d'habilitation par carte, compteur d'authentification — aucun de ces champs n'existe côté backend).
- **API réelle** — hydrate le même store après un vrai login (`hydraterDepuisApi.ts`), et certains écrans (parc de cartes, habilitations, tableau de bord) ont des widgets dédiés qui lisent/écrivent directement l'API, indépendamment du store mock.

**Bugs trouvés et corrigés en testant bout-en-bout** (dashboard réel + backend réel + Postgres réel, pas seulement en unitaire) :

- **Store jamais resynchronisé après une action réelle.** Révoquer ou émettre une carte via le panneau serveur (API réelle) ne mettait à jour que ce panneau — le formulaire d'émission, lui, lisait le store principal (hydraté une seule fois, au login) et continuait de croire une carte active alors qu'elle venait d'être révoquée. Fix : `hydraterDepuisApi()` rappelé après chaque action réelle sur les cartes. Vérifié en cliquant réellement le bouton, sans recharger la page.
- **Carte permanente = page blanche.** `date_expiration NULL` (carte sans échéance, cas réel prévu par le schéma) était traduit en `'—'` par l'adaptateur, et `formaterDate('—')` levait `RangeError: Invalid time value` sans error boundary — `/mon-espace` rendait une page entièrement noire pour ce cas. Fix : dates sentinelles valides (`2999-01-01` pour "permanente") plutôt qu'un texte non parsable.
- **Toutes les alertes affichées "Transaction suspecte".** L'adaptateur de type d'alerte ne connaissait pas `anomalie_paiement`/`anomalie_acces` — les seules valeurs réellement écrites par `seed.py` et `ia/scorer.py` — et retombait systématiquement sur le type générique, y compris pour les alertes d'accès. Fix : ajout des deux clés manquantes au mapping.
- **`uid_carte()` (helper de test) cassé par une carte réémise.** Supposait une seule carte par matricule (`.scalar_one()` sans filtre de statut) ; le schéma autorise explicitement l'historique 1-N (révocation + réémission). Cassait `MultipleResultsFound` dès qu'un employé avait plus d'une carte en base, découvert en ajoutant le test d'émission.

## Lancer et tester

Voir [`README.md`](../README.md) pour les commandes exactes. En résumé : Postgres via Docker, `seed.py` pour les données de test (mot de passe dev commun : `ChangeMoi123!`), `pytest` pour les 100 tests (`backend/app/tests/` + `backend/securite/tests/`), `db/test_contraintes.py` pour les 14 contraintes SQL testées indépendamment des tests applicatifs.
