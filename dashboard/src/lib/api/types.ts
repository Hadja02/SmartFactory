/**
 * Contrats de l'API Smart Factory, transcrits des schémas Pydantic du
 * backend (`schemas.py` de chaque domaine, sous `backend/app`).
 *
 * Ces types conservent la casse serpent et le vocabulaire du serveur :
 * ce sont les données telles qu'elles arrivent sur le fil. La traduction
 * vers le modèle de l'interface (`@/types`) est isolée dans
 * `adapters.ts`, pour qu'une évolution du backend se voie en un seul
 * endroit au lieu d'essaimer dans les écrans.
 */

/* ------------------------------------------------------------------ */
/* Authentification                                                     */
/* ------------------------------------------------------------------ */

export interface JetonApi {
  access_token: string;
  token_type: string;
}

/** Rôles du backend — `employe.role`, contraint par CHECK en base. */
export type RoleApi = 'employe' | 'superviseur' | 'admin_securite';

/**
 * Charge utile du JWT : identifiant et rôle, décodés pour peupler la
 * session sans attendre de réponse serveur. Pour le reste de l'identité
 * (nom, prénom), voir `EmployeConnecteApi` / `GET /auth/me`.
 */
export interface ChargeJeton {
  sub: string;
  role: RoleApi;
  exp: number;
}

/** Réponse de `GET /auth/me` — identité complète du porteur du jeton. */
export interface EmployeConnecteApi {
  id_employe: number;
  matricule: string;
  nom: string;
  prenom: string;
  role: RoleApi;
}

/* ------------------------------------------------------------------ */
/* Cartes                                                               */
/* ------------------------------------------------------------------ */

export type StatutCarteApi = 'active' | 'suspendue' | 'revoquee' | 'perdue';

export interface MonCompteApi {
  id_carte: number;
  uid: string;
  statut: StatutCarteApi;
  solde: number;
  type_carte: string;
  date_emission: string;
  date_expiration: string | null;
}

export interface CarteApi {
  id_carte: number;
  uid: string;
  statut: StatutCarteApi;
}

/* ------------------------------------------------------------------ */
/* Accès                                                                */
/* ------------------------------------------------------------------ */

export interface DefiApi {
  /** Aléa de 16 octets en hexadécimal, à usage unique, valable 30 s. */
  defi: string;
}

export interface BadgeageApi {
  uid_carte: string;
  sens: 'entree' | 'sortie';
  /** Réponse HMAC au défi — preuve que la carte détient sa clé diversifiée. */
  reponse_defi: string;
  /**
   * Réservé aux terminaux mobiles, sans zone fixe en base. Un lecteur
   * rattaché à une zone impose la sienne : le champ est alors ignoré.
   */
  id_zone?: number;
}

export interface AccesJournalApi {
  id_acces: number;
  resultat: 'autorise' | 'refuse';
  motif_refus: string | null;
  horodatage: string;
}

export interface EntreeJournalAccesApi {
  id_acces: number;
  id_carte: number;
  uid_carte: string;
  id_zone: number;
  nom_zone: string;
  terminal_id: string;
  sens: 'entree' | 'sortie';
  resultat: 'autorise' | 'refuse';
  motif_refus: string | null;
  horodatage: string;
  matricule: string | null;
}

/* ------------------------------------------------------------------ */
/* Transactions                                                         */
/* ------------------------------------------------------------------ */

export type TypeTransactionApi = 'paiement' | 'rechargement' | 'remboursement';

/** Crédits acceptés par `POST /transactions/rechargement`. */
export type TypeCreditApi = 'rechargement' | 'remboursement';

export interface PaiementApi {
  uid_carte: string;
  /** Chaîne décimale : le serveur attend un NUMERIC(10,2), pas un flottant. */
  montant: string;
  /** Clé de rejeu : un second envoi de la même référence est rejeté en 409. */
  reference_idempotence: string;
  /** Preuve anti-clonage — le débit l'exige au même titre que le badgeage. */
  reponse_defi: string;
}

export interface RechargementApi {
  uid_carte: string;
  type_transaction: TypeCreditApi;
  montant: string;
  reference_idempotence: string;
  /** Justification, journalisée nominativement dans la piste d'audit. */
  motif: string;
}

export interface TransactionApi {
  id_transaction: number;
  solde_apres: number;
  statut: string;
  created_at: string;
}

export interface HistoriqueTransactionApi {
  id_transaction: number;
  type_transaction: TypeTransactionApi;
  montant: number;
  solde_apres: number;
  terminal_id: string;
  statut: string;
  created_at: string;
}

/* ------------------------------------------------------------------ */
/* Alertes                                                              */
/* ------------------------------------------------------------------ */

export type StatutAlerteApi = 'nouvelle' | 'en_cours' | 'traitee' | 'faux_positif';

/** Statuts acceptés en écriture par `PATCH /alertes/{id}` — « nouvelle » n'en fait pas partie. */
export type StatutAlerteModifiableApi = 'en_cours' | 'traitee' | 'faux_positif';

export interface AlerteApi {
  id_alerte: number;
  type_alerte: string;
  id_transaction: number | null;
  id_accesjournal: number | null;
  /** Score du modèle, borné à [-1, 1] en base — pas la même échelle que le moteur local (0-100). */
  score_anomalie: number | null;
  gravite: string;
  statut: StatutAlerteApi;
  created_at: string;
  resolved_at: string | null;
}

/* ------------------------------------------------------------------ */
/* Droits d'accès                                                       */
/* ------------------------------------------------------------------ */

export interface DroitAccesApi {
  id_droit: number;
  id_employe: number;
  id_zone: number;
  date_debut: string;
  /** `null` = droit permanent. */
  date_fin: string | null;
  actif: boolean;
}

export interface DroitDetailleApi {
  id_droit: number;
  id_employe: number;
  matricule: string;
  id_zone: number;
  nom_zone: string;
  date_debut: string;
  date_fin: string | null;
  actif: boolean;
  accorde_par: number | null;
  matricule_accordant: string | null;
}

/* ------------------------------------------------------------------ */
/* Référentiels                                                         */
/* ------------------------------------------------------------------ */

export interface ZoneApi {
  id_zone: number;
  nom_zone: string;
  /** 1 à 5 côté serveur, contre 1 à 4 dans le modèle de la maquette. */
  niveau_securite: number;
  description: string | null;
}

export interface CarteParcApi {
  id_carte: number;
  uid: string;
  statut: StatutCarteApi;
  solde: number;
  date_expiration: string | null;
  id_employe: number;
  matricule: string;
  nom: string;
  prenom: string;
}

export interface EmployeApi {
  id_employe: number;
  matricule: string;
  nom: string;
  prenom: string;
  email: string;
  poste: string | null;
  departement: string | null;
  role: RoleApi;
  date_embauche: string;
  actif: boolean;
}

export interface PresenceDetailleeApi {
  id_presence: number;
  heure_entree: string;
  heure_sortie: string | null;
  date_jour: string;
  id_employe: number;
  matricule: string;
  nom: string;
  prenom: string;
  departement: string | null;
}

export interface TransactionDetailleeApi {
  id_transaction: number;
  type_transaction: TypeTransactionApi;
  montant: number;
  solde_apres: number;
  terminal_id: string;
  statut: string;
  created_at: string;
  id_carte: number;
  uid: string;
  id_employe: number;
  matricule: string;
  nom: string;
  prenom: string;
}

/* ------------------------------------------------------------------ */
/* Audit                                                                */
/* ------------------------------------------------------------------ */

export interface EntreeAuditApi {
  id_audit: number;
  id_acteur: number | null;
  type_acteur: string;
  action: string;
  cible_table: string | null;
  id_cible: number | null;
  donnees_avant: Record<string, unknown> | null;
  donnees_apres: Record<string, unknown> | null;
  hash_precedent: string;
  hash_courant: string;
  horodatage: string;
}

export interface VerificationIntegriteApi {
  integre: boolean;
  premiere_anomalie_id_audit: number | null;
}

export interface CheckpointApi {
  id_checkpoint: number;
  id_audit_couvert: number;
  hash_courant_couvert: string;
  empreinte_cle_publique: string;
  horodatage: string;
}

/* ------------------------------------------------------------------ */
/* Présence                                                             */
/* ------------------------------------------------------------------ */

export interface PointageApi {
  uid_carte: string;
  /** Le pointage engage la paie : il exige la même preuve qu'une porte. */
  reponse_defi: string;
}

export interface PresenceApi {
  id_presence: number;
  heure_entree: string;
  /** `null` tant que la session de travail est ouverte. */
  heure_sortie: string | null;
  date_jour: string;
}

/* ------------------------------------------------------------------ */
/* Santé                                                                */
/* ------------------------------------------------------------------ */

export interface SanteApi {
  statut: 'ok';
}
