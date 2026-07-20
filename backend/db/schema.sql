-- Smart Factory — Carte employé intelligente
-- Schéma PostgreSQL — MCD : EMPLOYE, CARTE, ZONEACCES, DROITACCES,
-- PRESENCE, TRANSACTION, ACCESJOURNAL, ALERTEIA, JOURNALAUDIT
--
-- Réfs : docs/Smart_Factory_Conception.docx, docs/diagrammes/figure*.png
-- Revu par agents database-reviewer + architect (voir historique projet).
--
-- Écarts volontaires vs MCD académique d'origine :
--   - DROITACCES : table ajoutée (hors MCD initial), liée à EMPLOYE (pas
--     CARTE) — un droit d'accès appartient à la personne, pas au badge
--     physique, sinon une réémission de carte efface tous les droits.
--   - CARTE↔EMPLOYE : 1-N historique + index unique partiel (1 carte
--     active/employé), au lieu du 1-1 strict du diagramme, pour permettre
--     révocation + réémission (cas d'usage documenté).
--   - ALERTEIA : FK vers TRANSACTION *et* ACCESJOURNAL (XOR via
--     num_nonnulls). Le MCD source ne référence que TRANSACTION, mais le
--     scénario de séquence documenté déclenche une alerte depuis un
--     badgeage, pas un paiement — trou du MCD source comblé ici.
--   - JOURNALAUDIT : hash chaining (prev_hash/hash_courant) au lieu du
--     HMAC simple du MCD source, pour un audit inviolable par construction.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============================================================
-- EMPLOYE
-- ============================================================
CREATE TABLE employe (
    id_employe      INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    matricule       VARCHAR(20) UNIQUE NOT NULL,
    nom             VARCHAR(100) NOT NULL,
    prenom          VARCHAR(100) NOT NULL,
    email           VARCHAR(255) UNIQUE NOT NULL,
    poste           VARCHAR(100),
    departement     VARCHAR(100),
    role            VARCHAR(20) NOT NULL DEFAULT 'employe'
        CHECK (role IN ('employe', 'superviseur', 'admin_securite')),
    date_embauche   DATE NOT NULL DEFAULT CURRENT_DATE,
    actif           BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- IDENTIFIANT — credentials de connexion, séparés d'EMPLOYE à dessein :
-- une fuite/erreur de requête sur la table employe (lue par beaucoup de
-- code : dashboard, exports RH, etc.) n'expose jamais le hash. Porte
-- aussi le verrouillage de compte après échecs successifs.
-- ============================================================
CREATE TABLE identifiant (
    id_employe          INTEGER PRIMARY KEY REFERENCES employe(id_employe),
    mot_de_passe_hash    VARCHAR(255) NOT NULL,   -- bcrypt, jamais en clair
    tentatives_echouees  SMALLINT NOT NULL DEFAULT 0,
    verrouille_jusqu_a   TIMESTAMPTZ,
    derniere_connexion   TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- CARTE — badge RFID/NFC + porte-monnaie électronique
-- 1-N historique (revocation + réémission) ; 1 seule carte active/employé
-- ============================================================
-- type_carte restreint volontairement à des puces résistantes au clonage.
-- MIFARE Classic (Crypto-1, cassé publiquement depuis 2007-2008,
-- clonable avec un Proxmark3) est exclu par construction : le CHECK
-- n'autorise que des technologies avec authentification mutuelle par
-- clé diversifiée (DESFire EV3, AES-128, EAL5+) ou équivalent logiciel
-- pour la démo HCE (Host Card Emulation, cf. doc de conception).
-- reference_cle_diversifiee : pointeur/version vers la clé AES
-- diversifiée par carte, tenue en HSM/SAM côté terminal — jamais la
-- clé elle-même en base applicative (pas de secret carte en clair ici).
CREATE TABLE carte (
    id_carte                 INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    uid                      VARCHAR(64) UNIQUE NOT NULL,  -- UID physique RFID/NFC (simulé en Digital Twin)
    id_employe               INTEGER NOT NULL REFERENCES employe(id_employe),
    solde                    NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (solde >= 0),
    statut                   VARCHAR(20) NOT NULL DEFAULT 'active'
        CHECK (statut IN ('active', 'suspendue', 'revoquee', 'perdue')),
    type_carte                VARCHAR(20) NOT NULL DEFAULT 'MIFARE_DESFire_EV3'
        CHECK (type_carte IN ('MIFARE_DESFire_EV3', 'HCE_NFC_TYPE4')),
    reference_cle_diversifiee VARCHAR(64),               -- pointeur HSM/SAM, jamais la clé elle-même
    date_emission             DATE NOT NULL DEFAULT CURRENT_DATE,
    date_expiration           DATE,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_carte_employe ON carte(id_employe);
CREATE UNIQUE INDEX idx_carte_une_active_par_employe
    ON carte(id_employe) WHERE statut = 'active';

-- ============================================================
-- ZONEACCES
-- ============================================================
CREATE TABLE zoneacces (
    id_zone         INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nom_zone        VARCHAR(100) UNIQUE NOT NULL,
    niveau_securite SMALLINT NOT NULL CHECK (niveau_securite BETWEEN 1 AND 5),
    description     TEXT
);

-- ============================================================
-- TERMINAL — registre des devices autorisés (lecteurs RFID, TPE,
-- smartphones NFC). Sans ce registre, terminal_id serait une chaîne
-- libre : n'importe qui avec un accès réseau pourrait injecter des
-- accesjournal/transaction depuis un device inventé. empreinte_certificat
-- prépare le mTLS (couche securite/, pas encore implémentée) — la
-- vérification cryptographique du certificat se fait côté app, ce
-- registre garantit juste que l'id référence un device connu et actif.
-- ============================================================
CREATE TABLE terminal (
    id_terminal          VARCHAR(50) PRIMARY KEY,
    type_terminal        VARCHAR(20) NOT NULL
        CHECK (type_terminal IN ('lecteur_rfid', 'terminal_paiement', 'smartphone_nfc')),
    id_zone              INTEGER REFERENCES zoneacces(id_zone),  -- NULL : terminal mobile non fixe (HCE superviseur)
    cle_api_hash          VARCHAR(255) NOT NULL,  -- bcrypt, secret partagé en attendant le mTLS réel
    empreinte_certificat VARCHAR(128),
    statut               VARCHAR(20) NOT NULL DEFAULT 'actif' CHECK (statut IN ('actif', 'revoque')),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- DROITACCES — table de droits (employé <-> zone), ajoutée au MCD
-- pour porter les accès temporaires (cas d'usage superviseur).
-- Liée à EMPLOYE : le droit survit à une réémission de carte.
-- ============================================================
CREATE TABLE droitacces (
    id_droit        INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_employe      INTEGER NOT NULL REFERENCES employe(id_employe),
    id_zone         INTEGER NOT NULL REFERENCES zoneacces(id_zone),
    accorde_par     INTEGER REFERENCES employe(id_employe),  -- superviseur, NULL si droit initial
    date_debut      TIMESTAMPTZ NOT NULL DEFAULT now(),
    date_fin        TIMESTAMPTZ,                              -- NULL = permanent
    actif           BOOLEAN NOT NULL DEFAULT TRUE,
    CHECK (date_fin IS NULL OR date_fin > date_debut)
);

CREATE INDEX idx_droitacces_employe ON droitacces(id_employe);
CREATE INDEX idx_droitacces_zone ON droitacces(id_zone);
CREATE UNIQUE INDEX idx_droitacces_actif_unique
    ON droitacces(id_employe, id_zone) WHERE actif = TRUE;

-- ============================================================
-- PRESENCE — badgeage entrée/sortie (plusieurs paires/jour autorisées,
-- ex. pause déjeuner ; une seule session ouverte à la fois par employé)
-- ============================================================
CREATE TABLE presence (
    id_presence     INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_employe      INTEGER NOT NULL REFERENCES employe(id_employe),
    heure_entree    TIMESTAMPTZ NOT NULL,
    heure_sortie    TIMESTAMPTZ,
    date_jour       DATE NOT NULL GENERATED ALWAYS AS ((heure_entree AT TIME ZONE 'UTC')::date) STORED,
    CHECK (heure_sortie IS NULL OR heure_sortie > heure_entree)
);

CREATE INDEX idx_presence_employe_jour ON presence(id_employe, date_jour);
CREATE UNIQUE INDEX idx_presence_session_ouverte
    ON presence(id_employe) WHERE heure_sortie IS NULL;

-- ============================================================
-- TRANSACTION — monétique (cantine, etc.)
-- solde_apres est calculé par trigger (source unique de vérité),
-- jamais fourni par l'application : évite toute désynchronisation
-- avec carte.solde.
-- ============================================================
CREATE TABLE transaction (
    id_transaction  INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_carte        INTEGER NOT NULL REFERENCES carte(id_carte),
    type_transaction VARCHAR(20) NOT NULL
        CHECK (type_transaction IN ('paiement', 'rechargement', 'remboursement')),
    montant         NUMERIC(10,2) NOT NULL CHECK (montant > 0),
    solde_apres     NUMERIC(10,2),                     -- rempli par trigger, cf. plus bas
    terminal_id     VARCHAR(50) NOT NULL REFERENCES terminal(id_terminal),
    reference_idempotence VARCHAR(64) UNIQUE,           -- généré côté terminal, dédoublonne les retries réseau
    statut          VARCHAR(20) NOT NULL DEFAULT 'reussie'
        CHECK (statut IN ('reussie', 'echouee', 'annulee')),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_transaction_carte ON transaction(id_carte);
CREATE INDEX idx_transaction_date ON transaction(created_at);

CREATE OR REPLACE FUNCTION appliquer_transaction_sur_solde()
RETURNS TRIGGER AS $$
DECLARE
    statut_carte          VARCHAR(20);
    date_expiration_carte DATE;
    employe_actif         BOOLEAN;
    solde_courant         NUMERIC(10,2);
    nouveau_solde         NUMERIC(10,2);
BEGIN
    SELECT c.statut, c.date_expiration, c.solde, e.actif
    INTO statut_carte, date_expiration_carte, solde_courant, employe_actif
    FROM carte c JOIN employe e ON e.id_employe = c.id_employe
    WHERE c.id_carte = NEW.id_carte FOR UPDATE OF c;

    -- Carte volée/perdue/suspendue : bloque même une carte marquée
    -- 'revoquee'/'perdue' après un vol, sinon changer le statut ne
    -- protège rien concrètement (cf. cas d'usage "révoquer une carte
    -- compromise").
    IF statut_carte <> 'active' THEN
        RAISE EXCEPTION 'carte % non active (statut=%), transaction refusee',
            NEW.id_carte, statut_carte;
    END IF;

    IF date_expiration_carte IS NOT NULL AND date_expiration_carte < CURRENT_DATE THEN
        RAISE EXCEPTION 'carte % expiree le %, transaction refusee', NEW.id_carte, date_expiration_carte;
    END IF;

    -- Employé désactivé par RH (départ, etc.) sans révocation séparée
    -- de la carte : défense en profondeur, ne pas dépendre uniquement
    -- de ce qu'un humain pense à faire dans le bon ordre.
    IF NOT employe_actif THEN
        RAISE EXCEPTION 'employe titulaire de la carte % inactif, transaction refusee', NEW.id_carte;
    END IF;

    IF NEW.statut <> 'reussie' THEN
        NEW.solde_apres := solde_courant;
        RETURN NEW;
    END IF;

    -- (solde déjà verrouillé/lu par le SELECT ... FOR UPDATE ci-dessus)
    IF NEW.type_transaction = 'paiement' THEN
        nouveau_solde := solde_courant - NEW.montant;
    ELSE
        nouveau_solde := solde_courant + NEW.montant;
    END IF;

    IF nouveau_solde < 0 THEN
        RAISE EXCEPTION 'solde insuffisant sur la carte % : solde=%, montant demande=%',
            NEW.id_carte, solde_courant, NEW.montant;
    END IF;

    NEW.solde_apres := nouveau_solde;
    UPDATE carte SET solde = nouveau_solde WHERE id_carte = NEW.id_carte;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_transaction_maj_solde
    BEFORE INSERT ON transaction
    FOR EACH ROW EXECUTE FUNCTION appliquer_transaction_sur_solde();

-- ============================================================
-- ACCESJOURNAL — journal de badgeage aux zones (autorisé/refusé)
-- sens : anti-passback. Un lecteur réel de zone sécurisée a toujours
-- un sens (entrée/sortie) ; sans ça, aucun contrôle anti-passback
-- n'est possible (permettrait le partage de badge / talonnage, la
-- fraude que le moteur IA est censé détecter).
-- ============================================================
CREATE TABLE accesjournal (
    id_acces        INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_carte        INTEGER NOT NULL REFERENCES carte(id_carte),
    id_zone         INTEGER NOT NULL REFERENCES zoneacces(id_zone),
    terminal_id     VARCHAR(50) NOT NULL REFERENCES terminal(id_terminal),
    sens            VARCHAR(10) NOT NULL CHECK (sens IN ('entree', 'sortie')),
    resultat        VARCHAR(10) NOT NULL CHECK (resultat IN ('autorise', 'refuse')),
    motif_refus     VARCHAR(100),
    horodatage      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_accesjournal_carte ON accesjournal(id_carte);
CREATE INDEX idx_accesjournal_zone ON accesjournal(id_zone);
CREATE INDEX idx_accesjournal_date ON accesjournal(horodatage);
CREATE INDEX idx_accesjournal_passback
    ON accesjournal(id_carte, id_zone, horodatage DESC) WHERE resultat = 'autorise';

-- Vérifie, dans l'ordre : (1) la carte est active — une carte
-- 'perdue'/'revoquee'/'suspendue' (déclarée volée par l'employé, ou
-- révoquée par l'admin sécurité) ne doit plus jamais ouvrir de porte,
-- même si le lecteur local a un cache de droits obsolète ; (2)
-- l'anti-passback — un 2e "entree" (ou "sortie") d'affilée pour le
-- même couple carte/zone, sans le passage inverse entre les deux, est
-- physiquement incohérent (badge partagé, talonnage). Le trigger force
-- resultat='refuse' plutôt que de faire confiance à l'application —
-- même logique que le calcul de solde par trigger sur transaction.
CREATE OR REPLACE FUNCTION verifier_autorisation_acces()
RETURNS TRIGGER AS $$
DECLARE
    statut_carte          VARCHAR(20);
    date_expiration_carte DATE;
    id_employe_carte      INTEGER;
    employe_actif         BOOLEAN;
    droit_valide          BOOLEAN;
    dernier_sens          VARCHAR(10);
BEGIN
    IF NEW.resultat <> 'autorise' THEN
        RETURN NEW;  -- un refus déjà décidé par l'appli (droit manquant, etc.) : rien à vérifier de plus
    END IF;

    -- Sérialise les badgeages concurrents sur le même couple carte/zone :
    -- sans ce verrou, deux INSERT quasi simultanés peuvent tous les deux
    -- lire "aucune entrée autorisée précédente" (SELECT dernier_sens plus
    -- bas) avant que l'un des deux commit, et être acceptés tous les
    -- deux — exactement le scénario que l'anti-passback doit empêcher
    -- (badge partagé/talonnage). Trouvé en revue indépendante.
    PERFORM pg_advisory_xact_lock(hashtext(NEW.id_carte::text || ':' || NEW.id_zone::text));

    -- FOR UPDATE OF c : ferme aussi la fenêtre "révocation concurrente
    -- pendant un badgeage" (le trigger de solde sur transaction verrouille
    -- déjà la carte, celui-ci ne le faisait pas — asymétrie relevée en revue).
    SELECT c.statut, c.date_expiration, c.id_employe, e.actif
    INTO statut_carte, date_expiration_carte, id_employe_carte, employe_actif
    FROM carte c JOIN employe e ON e.id_employe = c.id_employe
    WHERE c.id_carte = NEW.id_carte FOR UPDATE OF c;

    IF statut_carte <> 'active' THEN
        NEW.resultat := 'refuse';
        NEW.motif_refus := 'carte_' || statut_carte;  -- carte_perdue / carte_revoquee / carte_suspendue
        RETURN NEW;
    END IF;

    IF date_expiration_carte IS NOT NULL AND date_expiration_carte < CURRENT_DATE THEN
        NEW.resultat := 'refuse';
        NEW.motif_refus := 'carte_expiree';
        RETURN NEW;
    END IF;

    IF NOT employe_actif THEN
        NEW.resultat := 'refuse';
        NEW.motif_refus := 'employe_inactif';
        RETURN NEW;
    END IF;

    -- Le coeur de DROITACCES : sans ce contrôle, la table entière
    -- (ajoutée pour porter les accès temporaires) n'était vérifiée
    -- nulle part, et accesjournal pouvait autoriser n'importe quel
    -- badgeage.
    SELECT EXISTS (
        SELECT 1 FROM droitacces d
        WHERE d.id_employe = id_employe_carte AND d.id_zone = NEW.id_zone
          AND d.actif AND (d.date_fin IS NULL OR d.date_fin > now())
    ) INTO droit_valide;

    IF NOT droit_valide THEN
        NEW.resultat := 'refuse';
        NEW.motif_refus := 'droit_acces_absent_ou_expire';
        RETURN NEW;
    END IF;

    SELECT sens INTO dernier_sens
    FROM accesjournal
    WHERE id_carte = NEW.id_carte AND id_zone = NEW.id_zone AND resultat = 'autorise'
    ORDER BY horodatage DESC
    LIMIT 1;

    IF dernier_sens IS NULL THEN
        IF NEW.sens = 'sortie' THEN
            NEW.resultat := 'refuse';
            NEW.motif_refus := 'anti_passback_sortie_sans_entree';
        END IF;
    ELSIF dernier_sens = NEW.sens THEN
        NEW.resultat := 'refuse';
        NEW.motif_refus := 'anti_passback_' || NEW.sens || '_repetee';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_accesjournal_verifier_autorisation
    BEFORE INSERT ON accesjournal
    FOR EACH ROW EXECUTE FUNCTION verifier_autorisation_acces();

-- ============================================================
-- ALERTEIA — sorties du moteur IA (Isolation Forest)
-- Origine = TRANSACTION (fraude paiement) OU ACCESJOURNAL (badgeage
-- anormal), jamais les deux : cf. scénario "badgeage suspect" du doc.
-- score_anomalie : plage alignée sur IsolationForest.decision_function
-- (scikit-learn), typiquement dans [-1, 1].
-- ============================================================
CREATE TABLE alerteia (
    id_alerte       INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    type_alerte     VARCHAR(50) NOT NULL,               -- ex: anomalie_paiement, anomalie_acces, clonage_suspecte
    id_transaction  INTEGER REFERENCES transaction(id_transaction),
    id_accesjournal INTEGER REFERENCES accesjournal(id_acces),
    score_anomalie  NUMERIC(6,4) CHECK (score_anomalie BETWEEN -1 AND 1),
    gravite         VARCHAR(10) NOT NULL
        CHECK (gravite IN ('faible', 'moyenne', 'haute', 'critique')),
    statut          VARCHAR(20) NOT NULL DEFAULT 'nouvelle'
        CHECK (statut IN ('nouvelle', 'en_cours', 'traitee', 'faux_positif')),
    details         JSONB,
    traite_par      INTEGER REFERENCES employe(id_employe),  -- admin sécurité
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at     TIMESTAMPTZ,
    CHECK (num_nonnulls(id_transaction, id_accesjournal) = 1)
);

CREATE INDEX idx_alerteia_statut ON alerteia(statut);
CREATE INDEX idx_alerteia_transaction ON alerteia(id_transaction);
CREATE INDEX idx_alerteia_accesjournal ON alerteia(id_accesjournal);

-- ============================================================
-- JOURNALAUDIT — append-only, hash chaining (inviolable)
-- ============================================================
CREATE TABLE journalaudit (
    id_audit        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_acteur       INTEGER REFERENCES employe(id_employe),   -- NULL si moteur IA / système
    type_acteur     VARCHAR(20) NOT NULL
        CHECK (type_acteur IN ('employe', 'superviseur', 'admin_securite', 'systeme_ia')),
    action          VARCHAR(100) NOT NULL,                    -- ex: revocation_carte, modification_droitacces
    cible_table     VARCHAR(50),
    id_cible        INTEGER,
    donnees_avant   JSONB,
    donnees_apres   JSONB,
    hash_precedent  CHAR(64) NOT NULL,                        -- hash de l'entrée précédente (genesis = 64 zéros)
    hash_courant    CHAR(64) NOT NULL UNIQUE,                 -- SHA256(champs || hash_precedent), calculé applicativement
    horodatage      TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- Empêche d'attribuer une action IA à un humain ou inversement :
    -- systeme_ia doit toujours avoir id_acteur NULL, tout le reste doit
    -- désigner un acteur humain précis (pas d'action "anonyme" qui
    -- n'est pas explicitement systeme_ia).
    CHECK ((type_acteur = 'systeme_ia') = (id_acteur IS NULL))
);
-- Limite connue, non corrigée ici : rien ne vérifie que
-- alerteia.traite_par référence bien un employe avec role='admin_securite'
-- (CHECK ne peut pas faire de sous-requête). Nécessite soit un trigger
-- dédié, soit l'application une fois le RBAC de backend/app/ en place —
-- même famille de report que la RLS (cf. roles.sql).

CREATE INDEX idx_journalaudit_acteur ON journalaudit(id_acteur);
CREATE INDEX idx_journalaudit_date ON journalaudit(horodatage);

-- Append-only : bloque toute modification/suppression a posteriori.
-- Le hash chaining garantit l'intégrité ; ces triggers + REVOKE (voir
-- roles.sql) garantissent l'immutabilité côté DB — sauf contre le
-- propriétaire de la table (droits DDL), qu'aucun mécanisme interne à
-- cette base ne peut contraindre. D'où journalaudit_checkpoint
-- ci-dessous : ancrage externe via signature PKI (couche securite/),
-- pour détecter une falsification même par un DBA malveillant.
CREATE OR REPLACE FUNCTION bloquer_modif_audit()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'journalaudit est append-only : UPDATE/DELETE/TRUNCATE interdits';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_journalaudit_immutable
    BEFORE UPDATE OR DELETE ON journalaudit
    FOR EACH ROW EXECUTE FUNCTION bloquer_modif_audit();

CREATE TRIGGER trg_journalaudit_no_truncate
    BEFORE TRUNCATE ON journalaudit
    FOR EACH STATEMENT EXECUTE FUNCTION bloquer_modif_audit();

-- ============================================================
-- JOURNALAUDIT_CHECKPOINT — ancrage externe périodique
-- Un job planifié (couche securite/, module PKI) signe hash_courant
-- du dernier journalaudit avec la clé privée de l'admin sécurité et
-- écrit ce checkpoint ici ET vers un support hors base (fichier signé
-- exporté, dépôt git, etc.). Rejouer la chaîne de hash entre deux
-- checkpoints signés détecte toute altération, y compris par un
-- propriétaire de la table journalaudit.
-- ============================================================
CREATE TABLE journalaudit_checkpoint (
    id_checkpoint       INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    id_audit_couvert     BIGINT NOT NULL REFERENCES journalaudit(id_audit),
    hash_courant_couvert CHAR(64) NOT NULL,             -- doit correspondre à journalaudit.hash_courant à cet id
    signature_pki         TEXT NOT NULL,                 -- signature de hash_courant_couvert par la clé privée admin sécurité
    empreinte_cle_publique VARCHAR(64) NOT NULL,          -- identifie quelle clé a signé (rotation de clé possible)
    horodatage             TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- UNIQUE, pas un index simple : sans ça rien n'empêche deux checkpoints
-- de couvrir le même id_audit (bloat + casse l'hypothèse "un ancrage
-- par tranche"), trouvé en revue indépendante (security-reviewer).
CREATE UNIQUE INDEX idx_checkpoint_audit ON journalaudit_checkpoint(id_audit_couvert);

-- Append-only également : un checkpoint falsifié après coup perdrait sa valeur de preuve.
CREATE TRIGGER trg_checkpoint_immutable
    BEFORE UPDATE OR DELETE ON journalaudit_checkpoint
    FOR EACH ROW EXECUTE FUNCTION bloquer_modif_audit();

-- Sans ce trigger, rien n'empêchait d'insérer un checkpoint avec un
-- hash_courant_couvert qui ne correspond PAS au vrai hash_courant de
-- journalaudit à cet id_audit — une signature PKI valide sur un hash
-- inventé serait indiscernable d'une vraie preuve. Trouvé en revue
-- indépendante (database-reviewer).
CREATE OR REPLACE FUNCTION verifier_hash_checkpoint()
RETURNS TRIGGER AS $$
DECLARE
    hash_reel CHAR(64);
BEGIN
    SELECT hash_courant INTO hash_reel FROM journalaudit WHERE id_audit = NEW.id_audit_couvert;
    IF hash_reel IS NULL THEN
        RAISE EXCEPTION 'id_audit_couvert % introuvable dans journalaudit', NEW.id_audit_couvert;
    END IF;
    IF hash_reel <> NEW.hash_courant_couvert THEN
        RAISE EXCEPTION 'hash_courant_couvert ne correspond pas à journalaudit.hash_courant pour id_audit %', NEW.id_audit_couvert;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_checkpoint_verifier_hash
    BEFORE INSERT ON journalaudit_checkpoint
    FOR EACH ROW EXECUTE FUNCTION verifier_hash_checkpoint();
