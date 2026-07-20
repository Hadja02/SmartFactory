/**
 * Les routes de l'API Smart Factory, regroupées par domaine.
 *
 * Un module par domaine du backend (`router.py` de chaque dossier sous
 * `backend/app`), dans le même ordre, pour que la correspondance se lise
 * sans aller-retour. Chaque fonction ne fait que décrire sa route : le
 * transport, le jeton et les erreurs sont l'affaire de `client.ts`.
 *
 * Les opérations menées par un terminal reçoivent une `IdentiteTerminal`
 * plutôt que des champs dans le corps : le serveur attend ces secrets en
 * en-têtes, où ils ne se mélangent pas aux données métier.
 */

import { requete, type IdentiteTerminal } from './client';
import type {
  AccesJournalApi,
  AlerteApi,
  BadgeageApi,
  CarteApi,
  CarteParcApi,
  CheckpointApi,
  DefiApi,
  DroitAccesApi,
  DroitDetailleApi,
  EmployeApi,
  EmployeConnecteApi,
  EntreeAuditApi,
  EntreeJournalAccesApi,
  HistoriqueTransactionApi,
  JetonApi,
  MonCompteApi,
  PaiementApi,
  PointageApi,
  PresenceApi,
  PresenceDetailleeApi,
  RechargementApi,
  SanteApi,
  StatutAlerteApi,
  StatutAlerteModifiableApi,
  StatutCarteApi,
  TransactionApi,
  TransactionDetailleeApi,
  VerificationIntegriteApi,
  ZoneApi,
} from './types';

/* ------------------------------------------------------------------ */
/* Santé — GET /sante                                                   */
/* ------------------------------------------------------------------ */

/**
 * Sonde de disponibilité. Le backend y exécute un `SELECT 1` : un
 * succès atteste que la base répond, pas seulement le processus web.
 */
export function sante(signal?: AbortSignal): Promise<SanteApi> {
  return requete<SanteApi>('/sante', { authentifie: false, signal });
}

/* ------------------------------------------------------------------ */
/* Authentification — POST /auth/login                                  */
/* ------------------------------------------------------------------ */

export const auth = {
  /**
   * Échange matricule + mot de passe contre un JWT valable une heure.
   * Cinq échecs verrouillent le compte quinze minutes (423), et le
   * serveur limite le débit par origine (429).
   */
  connexion(matricule: string, motDePasse: string): Promise<JetonApi> {
    return requete<JetonApi>('/auth/login', {
      methode: 'POST',
      authentifie: false,
      corps: { matricule, mot_de_passe: motDePasse },
    });
  },

  /** Identité du porteur du jeton — le JWT ne porte que l'id et le rôle. */
  moi(signal?: AbortSignal): Promise<EmployeConnecteApi> {
    return requete<EmployeConnecteApi>('/auth/me', { signal });
  },
};

/* ------------------------------------------------------------------ */
/* Zones — GET /zones                                                   */
/* ------------------------------------------------------------------ */

export const zones = {
  /** Référentiel des zones, lisible par tout compte authentifié. */
  lister(signal?: AbortSignal): Promise<ZoneApi[]> {
    return requete<ZoneApi[]>('/zones', { signal });
  },
};

/* ------------------------------------------------------------------ */
/* Employés — GET /employes                                             */
/* ------------------------------------------------------------------ */

export const employes = {
  /** Annuaire du personnel. Réservé à l'encadrement. */
  lister(inclureInactifs?: boolean, signal?: AbortSignal): Promise<EmployeApi[]> {
    return requete<EmployeApi[]>('/employes', {
      parametres: { inclure_inactifs: inclureInactifs },
      signal,
    });
  },
};

/* ------------------------------------------------------------------ */
/* Cartes — GET /cartes · /moi · POST /{id}/revoquer                    */
/* ------------------------------------------------------------------ */

export const cartes = {
  /** Parc complet et porteurs. Réservé à l'encadrement. */
  lister(statut?: StatutCarteApi, signal?: AbortSignal): Promise<CarteParcApi[]> {
    return requete<CarteParcApi[]>('/cartes', { parametres: { statut }, signal });
  },

  /**
   * Carte active du porteur du jeton. Le backend filtre sur
   * l'identifiant du JWT et n'accepte aucun identifiant de carte en
   * paramètre : un employé ne peut pas viser celle d'un autre.
   */
  maCarte(signal?: AbortSignal): Promise<MonCompteApi> {
    return requete<MonCompteApi>('/cartes/moi', { signal });
  },

  /** Émission d'une carte pour un employé. UID et clé générés côté
   * serveur — réservée à l'encadrement. */
  emettre(matriculeEmploye: string, soldeInitial?: string): Promise<CarteApi> {
    return requete<CarteApi>('/cartes', {
      methode: 'POST',
      corps: { matricule_employe: matriculeEmploye, solde_initial: soldeInitial },
    });
  },

  /** Révocation définitive. Réservée au rôle `admin_securite`. */
  revoquer(idCarte: number, motif: string): Promise<CarteApi> {
    return requete<CarteApi>(`/cartes/${idCarte}/revoquer`, {
      methode: 'POST',
      corps: { motif },
    });
  },
};

/* ------------------------------------------------------------------ */
/* Accès — POST /acces/defi · POST /acces · GET /acces                  */
/* ------------------------------------------------------------------ */

export const acces = {
  /**
   * Premier temps d'une opération sur carte : demande d'un défi. La
   * carte y répond avec sa clé diversifiée, qui ne quitte jamais la
   * puce ; c'est ce qui distingue une carte légitime d'un clone qui
   * n'aurait copié que l'UID.
   *
   * Ouverte à tout terminal authentifié — badgeage, paiement et pointage
   * en dépendent tous. Un POST, pas un GET : l'identité du terminal n'a
   * rien à faire dans une URL.
   */
  defi(uidCarte: string, terminal: IdentiteTerminal, signal?: AbortSignal): Promise<DefiApi> {
    return requete<DefiApi>('/acces/defi', {
      methode: 'POST',
      authentifie: false,
      terminal,
      corps: { uid_carte: uidCarte },
      signal,
    });
  },

  /**
   * Second temps : badgeage avec la réponse au défi. La zone n'est pas
   * transmise — elle vient de l'inscription du lecteur en base — sauf
   * pour un terminal mobile, qui n'en a pas.
   */
  badger(requeteBadgeage: BadgeageApi, terminal: IdentiteTerminal): Promise<AccesJournalApi> {
    return requete<AccesJournalApi>('/acces', {
      methode: 'POST',
      authentifie: false,
      terminal,
      corps: requeteBadgeage,
    });
  },

  /** Journal des passages. Réservé à l'encadrement. */
  journal(
    options: { limite?: number; idZone?: number; resultat?: 'autorise' | 'refuse' } = {},
    signal?: AbortSignal,
  ): Promise<EntreeJournalAccesApi[]> {
    return requete<EntreeJournalAccesApi[]>('/acces', {
      parametres: {
        limite: options.limite,
        id_zone: options.idZone,
        resultat: options.resultat,
      },
      signal,
    });
  },
};

/* ------------------------------------------------------------------ */
/* Transactions — GET /moi · POST /transactions · /rechargement         */
/* ------------------------------------------------------------------ */

export const transactions = {
  /** Historique monétique du porteur du jeton, cinquante lignes au plus. */
  mesTransactions(signal?: AbortSignal): Promise<HistoriqueTransactionApi[]> {
    return requete<HistoriqueTransactionApi[]>('/transactions/moi', { signal });
  },

  /** Mouvements de toute la monétique interne. Réservé à l'encadrement. */
  listerToutes(signal?: AbortSignal): Promise<TransactionDetailleeApi[]> {
    return requete<TransactionDetailleeApi[]>('/transactions', { signal });
  },

  /**
   * Débit du porte-monnaie, depuis un terminal de paiement. Exige la
   * preuve anti-clonage : une carte dont on n'a copié que l'UID est
   * refusée. La `reference_idempotence` rend l'opération rejouable sans
   * risque — un second envoi est rejeté en 409 plutôt que débité deux fois.
   */
  payer(paiement: PaiementApi, terminal: IdentiteTerminal): Promise<TransactionApi> {
    return requete<TransactionApi>('/transactions', {
      methode: 'POST',
      authentifie: false,
      terminal,
      corps: paiement,
    });
  },

  /**
   * Crédit — rechargement ou remboursement. Exige *et* un terminal
   * reconnu *et* un compte d'encadrement : le crédit était auparavant un
   * simple champ du paiement, si bien qu'une clé de terminal suffisait à
   * créditer n'importe quelle carte.
   */
  recharger(credit: RechargementApi, terminal: IdentiteTerminal): Promise<TransactionApi> {
    return requete<TransactionApi>('/transactions/rechargement', {
      methode: 'POST',
      terminal,
      corps: credit,
    });
  },
};

/* ------------------------------------------------------------------ */
/* Alertes — GET /alertes · PATCH /alertes/{id}                         */
/* ------------------------------------------------------------------ */

export const alertes = {
  /** File des alertes du moteur de détection. Encadrement uniquement. */
  lister(statut?: StatutAlerteApi, signal?: AbortSignal): Promise<AlerteApi[]> {
    return requete<AlerteApi[]>('/alertes', { parametres: { statut }, signal });
  },

  /** Classement d'une alerte. Réservé au rôle `admin_securite`. */
  traiter(idAlerte: number, statut: StatutAlerteModifiableApi): Promise<AlerteApi> {
    return requete<AlerteApi>(`/alertes/${idAlerte}`, {
      methode: 'PATCH',
      corps: { statut },
    });
  },
};

/* ------------------------------------------------------------------ */
/* Droits d'accès — GET · POST · DELETE /droits                         */
/* ------------------------------------------------------------------ */

export const droits = {
  /** Habilitations en vigueur, pour revue. */
  lister(
    options: { idZone?: number; inclureInactifs?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<DroitDetailleApi[]> {
    return requete<DroitDetailleApi[]>('/droits', {
      parametres: { id_zone: options.idZone, inclure_inactifs: options.inclureInactifs },
      signal,
    });
  },

  /**
   * Octroi d'un accès à une zone, permanent si `dateFin` est omise. Un
   * superviseur ne peut déléguer que les zones auxquelles il a lui-même
   * accès ; l'administrateur sécurité n'est pas borné.
   */
  accorder(params: {
    matriculeEmploye: string;
    idZone: number;
    dateFin?: string | null;
  }): Promise<DroitAccesApi> {
    return requete<DroitAccesApi>('/droits', {
      methode: 'POST',
      corps: {
        matricule_employe: params.matriculeEmploye,
        id_zone: params.idZone,
        date_fin: params.dateFin ?? null,
      },
    });
  },

  /**
   * Reprise d'un accès. Le droit est désactivé, pas supprimé : l'octroi
   * initial reste lisible dans l'historique.
   */
  reprendre(idDroit: number): Promise<null> {
    return requete<null>(`/droits/${idDroit}`, { methode: 'DELETE' });
  },
};

/* ------------------------------------------------------------------ */
/* Audit — GET /audit · /verifier-integrite · POST /checkpoint          */
/* ------------------------------------------------------------------ */

export const audit = {
  /** Journal d'audit, du plus récent au plus ancien. Limite bornée à 1000. */
  lister(
    options: { limite?: number; cibleTable?: string } = {},
    signal?: AbortSignal,
  ): Promise<EntreeAuditApi[]> {
    return requete<EntreeAuditApi[]>('/audit', {
      parametres: { limite: options.limite, cible_table: options.cibleTable },
      signal,
    });
  },

  /**
   * Rejoue toute la chaîne de hachage depuis l'entrée de genèse et
   * recalcule chaque condensé. Désigne la première entrée fautive s'il
   * y en a une.
   */
  verifierIntegrite(signal?: AbortSignal): Promise<VerificationIntegriteApi> {
    return requete<VerificationIntegriteApi>('/audit/verifier-integrite', { signal });
  },

  /**
   * Ancre le dernier condensé du journal par une signature Ed25519.
   * Ferme l'angle mort du chaînage seul, qu'un administrateur de base
   * pourrait réécrire de bout en bout : la signature, elle, exige la
   * clé privée. Répond 503 si la PKI n'est pas provisionnée.
   */
  creerCheckpoint(): Promise<CheckpointApi> {
    return requete<CheckpointApi>('/audit/checkpoint', { methode: 'POST' });
  },
};

/* ------------------------------------------------------------------ */
/* Présence — POST /presence/badger · GET /presence/moi                 */
/* ------------------------------------------------------------------ */

export const presence = {
  /**
   * Pointage à bascule : ouvre la session de travail si aucune n'est
   * ouverte, la referme sinon.
   *
   * Passe désormais par un lecteur et la carte du porteur — un jeton
   * suffisait autrefois, ce qui permettait de pointer depuis n'importe
   * quel navigateur.
   */
  badger(pointage: PointageApi, terminal: IdentiteTerminal): Promise<PresenceApi> {
    return requete<PresenceApi>('/presence/badger', {
      methode: 'POST',
      authentifie: false,
      terminal,
      corps: pointage,
    });
  },

  /** Pointages du porteur du jeton, du plus récent au plus ancien. */
  mesPointages(signal?: AbortSignal): Promise<PresenceApi[]> {
    return requete<PresenceApi[]>('/presence/moi', { signal });
  },

  /** Pointages de tout le personnel, filtrable par jour. Réservé à l'encadrement. */
  listerToutes(dateJour?: string, signal?: AbortSignal): Promise<PresenceDetailleeApi[]> {
    return requete<PresenceDetailleeApi[]>('/presence', {
      parametres: { date_jour: dateJour },
      signal,
    });
  },
};
