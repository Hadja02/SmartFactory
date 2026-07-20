-- Rôle applicatif utilisé par le backend FastAPI.
-- Défense en profondeur pour journalaudit / journalaudit_checkpoint :
-- même si le trigger d'immutabilité (schema.sql) est contourné par un
-- bug applicatif, ce rôle n'a physiquement pas le droit d'altérer les
-- entrées d'audit ni leurs ancrages externes.
-- Limite connue : ne protège pas contre le propriétaire de la table
-- (droits DDL) — cf. journalaudit_checkpoint dans schema.sql pour le
-- mécanisme d'ancrage externe qui couvre ce cas.
--
-- CE QUI N'EST PAS FAIT ICI, ET POURQUOI : ce fichier ne définit qu'un
-- contrôle d'accès grossier (un seul rôle, droits par table). Pas de
-- Row-Level Security (ex: un employé ne devrait lire que ses propres
-- lignes dans transaction/presence/accesjournal). Ce n'est pas un choix
-- de confort — une policy RLS a besoin de savoir qui fait la requête
-- (ex: current_setting('app.employe_id')), ce qui suppose une couche
-- d'authentification côté backend/app/ qui n'existe pas encore à ce
-- stade (étape 1 = uniquement le socle DB). À faire dès que l'auth
-- JWT/session de backend/app/ est en place : ENABLE ROW LEVEL SECURITY
-- sur transaction/presence/accesjournal + policies par rôle.

CREATE ROLE smart_factory_app LOGIN PASSWORD 'change_moi_en_dev_via_env';

GRANT CONNECT ON DATABASE smart_factory TO smart_factory_app;
GRANT USAGE ON SCHEMA public TO smart_factory_app;

-- Pas de DELETE : employe/carte/droitacces/presence/transaction/
-- accesjournal/alerteia ont toutes un pattern soft-delete (actif,
-- statut, date_fin) — aucun cas d'usage app ne justifie un DELETE
-- physique, et c'est la porte la plus directe pour effacer une preuve
-- de fraude (supprimer une ligne transaction/accesjournal plutôt que
-- la modifier). Trouvé en revue indépendante (security-reviewer).
GRANT SELECT, INSERT, UPDATE ON
    employe, carte, zoneacces, droitacces, presence,
    transaction, accesjournal, alerteia
TO smart_factory_app;

-- identifiant/terminal ajoutées bien après la création de ce fichier
-- (couche auth) sans que les GRANT suivent — sans ça, login et auth
-- terminal sont cassés avec le vrai rôle applicatif. Masqué jusqu'ici
-- car tous les tests tournent en smart_factory_owner, jamais avec ce
-- rôle. Trouvé indépendamment par 2 agents (database-reviewer +
-- security-reviewer). Pas d'INSERT/DELETE : le provisioning (créer un
-- identifiant, enregistrer un terminal) reste manuel (seed.py, en
-- owner) tant que l'endpoint de provisioning n'existe pas (cf.
-- architecture.md).
GRANT SELECT, UPDATE ON identifiant TO smart_factory_app;
GRANT SELECT ON terminal TO smart_factory_app;

GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO smart_factory_app;

-- journalaudit + journalaudit_checkpoint : append-only strict,
-- même pour le rôle applicatif.
GRANT SELECT, INSERT ON journalaudit, journalaudit_checkpoint TO smart_factory_app;
REVOKE UPDATE, DELETE, TRUNCATE ON journalaudit, journalaudit_checkpoint FROM smart_factory_app;
REVOKE UPDATE, DELETE, TRUNCATE ON journalaudit, journalaudit_checkpoint FROM PUBLIC;
