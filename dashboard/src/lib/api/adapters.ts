/**
 * Traduction des contrats de l'API vers le modèle de l'interface.
 *
 * Les deux vocabulaires diffèrent — casse serpent contre capitales,
 * identifiants entiers contre chaînes, gravité « haute » contre
 * « ELEVEE ». Tout se règle ici : les écrans ne manipulent que les types
 * de `@/types`, quelle que soit l'origine de la donnée.
 *
 * Le modèle du backend est plus étroit que celui de la maquette : il
 * ignore le plafond journalier, le niveau d'habilitation, le point de
 * vente ou le score explicable. Les adaptateurs comblent ces trous par
 * des valeurs neutres plutôt que par des données inventées, et le
 * commentaire dit à chaque fois ce qui manque côté serveur.
 */

import type {
  AlerteIA,
  Employe,
  Gravite,
  JournalAudit,
  MotifRefus,
  Presence,
  Role,
  Service,
  StatutAlerte,
  StatutCarte,
  StatutTransaction,
  Transaction,
  TypeAlerte,
  TypeTransaction,
  ActionAudit,
  PointVente,
} from '@/types';
import { SERVICES } from '@/types';
import type {
  AlerteApi,
  EmployeApi,
  EntreeAuditApi,
  HistoriqueTransactionApi,
  PresenceApi,
  PresenceDetailleeApi,
  RoleApi,
  StatutAlerteApi,
  StatutCarteApi,
  TransactionDetailleeApi,
  TypeTransactionApi,
} from './types';

/* ------------------------------------------------------------------ */
/* Zones du backend                                                     */
/* ------------------------------------------------------------------ */

/**
 * Terminaux déclarés côté serveur, repris de `backend/db/seed.py`.
 *
 * Seul catalogue encore codé en dur : l'API expose désormais ses zones
 * (`GET /zones`) et son parc de cartes (`GET /cartes`), mais pas ses
 * terminaux — et pour cause, la liste s'accompagnerait de la question de
 * leurs clés. Le type indiqué ici sert à n'offrir que les opérations que
 * le matériel porte réellement ; le serveur tranche de toute façon.
 */
export const TERMINAUX_API = [
  { id: 'RFID-ATELIER-01', type: 'lecteur_rfid', zone: 'Atelier production' },
  { id: 'RFID-SERVEURS-01', type: 'lecteur_rfid', zone: 'Salle serveurs' },
  { id: 'TPE-CANTINE-01', type: 'terminal_paiement', zone: 'Cantine' },
  { id: 'BORNE-RH-01', type: 'terminal_paiement', zone: null },
] as const;

export type TerminalConnu = (typeof TERMINAUX_API)[number];

/** Terminaux qui ouvrent une porte ou enregistrent un pointage. */
export const LECTEURS_API = TERMINAUX_API.filter((t) => t.type === 'lecteur_rfid');

/** Terminaux qui débitent ou créditent un porte-monnaie. */
export const TERMINAUX_MONETIQUE = TERMINAUX_API.filter(
  (t) => t.type === 'terminal_paiement',
);

/* ------------------------------------------------------------------ */
/* Rôles et statuts                                                     */
/* ------------------------------------------------------------------ */

const ROLES_API: Record<RoleApi, Role> = {
  employe: 'EMPLOYE',
  superviseur: 'SUPERVISEUR',
  admin_securite: 'ADMIN_SECURITE',
};

export function versRole(role: RoleApi): Role {
  return ROLES_API[role] ?? 'EMPLOYE';
}

const STATUTS_CARTE: Record<StatutCarteApi, StatutCarte> = {
  active: 'ACTIVE',
  suspendue: 'SUSPENDUE',
  revoquee: 'REVOQUEE',
  perdue: 'PERDUE',
};

export function versStatutCarte(statut: StatutCarteApi): StatutCarte {
  return STATUTS_CARTE[statut] ?? 'SUSPENDUE';
}

/* ------------------------------------------------------------------ */
/* Transactions                                                         */
/* ------------------------------------------------------------------ */

const TYPES_TRANSACTION: Record<TypeTransactionApi, TypeTransaction> = {
  paiement: 'PAIEMENT',
  rechargement: 'RECHARGE',
  remboursement: 'REMBOURSEMENT',
};

/** `annulee` rejoint `REFUSEE` : dans les deux cas le solde n'a pas bougé. */
const STATUTS_TRANSACTION: Record<string, StatutTransaction> = {
  reussie: 'VALIDEE',
  echouee: 'REFUSEE',
  annulee: 'REFUSEE',
};

/**
 * Devine le point de vente d'après l'identifiant du terminal. La table
 * `terminal` porte bien un type et une zone, mais aucune route ne les
 * expose : l'identifiant est le seul indice qui arrive jusqu'ici.
 */
function pointVenteDepuisTerminal(terminalId: string): PointVente {
  const id = terminalId.toUpperCase();
  if (id.includes('CANTINE')) return 'CANTINE';
  if (id.includes('DISTRIB')) return 'DISTRIBUTEUR';
  if (id.includes('BOUTIQUE')) return 'BOUTIQUE';
  return 'GUICHET';
}

export function versTransaction(
  dto: HistoriqueTransactionApi,
  uidCarte: string,
  employeId: string,
): Transaction {
  const type = TYPES_TRANSACTION[dto.type_transaction] ?? 'PAIEMENT';
  return {
    id: `API-T${dto.id_transaction}`,
    reference: `TRX${dto.id_transaction}`,
    carteUid: uidCarte,
    employeId,
    type,
    montant: Number(dto.montant),
    soldeApres: Number(dto.solde_apres),
    pointVente: pointVenteDepuisTerminal(dto.terminal_id),
    terminalId: dto.terminal_id,
    horodatage: dto.created_at,
    statut: STATUTS_TRANSACTION[dto.statut] ?? 'EN_ATTENTE',
    motifRefus: null,
    libelle: type === 'RECHARGE' ? 'Rechargement du porte-monnaie' : 'Paiement interne',
    // Le backend ne fait pas encore tourner de scoring : afficher un
    // score inventé laisserait croire à une analyse qui n'a pas eu lieu.
    scoreIA: 0,
  };
}

/* ------------------------------------------------------------------ */
/* Alertes                                                              */
/* ------------------------------------------------------------------ */

const STATUTS_ALERTE: Record<StatutAlerteApi, StatutAlerte> = {
  nouvelle: 'NOUVELLE',
  en_cours: 'EN_COURS',
  traitee: 'RESOLUE',
  faux_positif: 'FAUX_POSITIF',
};

const GRAVITES: Record<string, Gravite> = {
  faible: 'FAIBLE',
  moyenne: 'MOYENNE',
  haute: 'ELEVEE',
  critique: 'CRITIQUE',
};

/**
 * Types connus de la maquette ; tout autre libellé retombe sur un type
 * générique. `anomalie_paiement`/`anomalie_acces` sont les valeurs
 * réellement écrites par seed.py et le scoring live (backend/ia/scorer.py)
 * — absentes ici, tout passait par le générique TRANSACTION_SUSPECTE,
 * y compris les alertes d'accès (mauvais libellé affiché à l'écran).
 */
const TYPES_ALERTE_API: Record<string, TypeAlerte> = {
  badgeage_hors_horaire: 'BADGEAGE_HORS_HORAIRE',
  usurpation_suspectee: 'USURPATION_SUSPECTEE',
  frequence_anormale: 'FREQUENCE_ANORMALE',
  deplacement_impossible: 'DEPLACEMENT_IMPOSSIBLE',
  transaction_suspecte: 'TRANSACTION_SUSPECTE',
  tentatives_repetees: 'TENTATIVES_REPETEES',
  clonage_suspecte: 'CLONAGE_SUSPECTE',
  anomalie_paiement: 'TRANSACTION_SUSPECTE',
  anomalie_acces: 'BADGEAGE_HORS_HORAIRE',
};

/**
 * Le backend note l'anomalie sur [-1, 1] (convention Isolation Forest,
 * négatif = anormal) là où l'interface attend 0 à 100, croissant avec la
 * gravité. La conversion inverse donc l'axe avant de le dilater.
 */
export function versScoreCentieme(score: number | null): number {
  if (score === null) return 0;
  return Math.round(Math.min(1, Math.max(-1, score)) * -50 + 50);
}

export function versAlerte(dto: AlerteApi): AlerteIA {
  const type = TYPES_ALERTE_API[dto.type_alerte.toLowerCase()] ?? 'TRANSACTION_SUSPECTE';
  const source = dto.id_transaction ?? dto.id_accesjournal;

  return {
    id: `API-AL${dto.id_alerte}`,
    type,
    gravite: GRAVITES[dto.gravite.toLowerCase()] ?? 'MOYENNE',
    statut: STATUTS_ALERTE[dto.statut] ?? 'NOUVELLE',
    // Le serveur renvoie l'identifiant de l'événement, pas celui de son
    // porteur : sans route de lecture des employés, le rapprochement
    // avec une fiche du personnel n'est pas possible.
    employeId: null,
    carteUid: null,
    zoneId: null,
    horodatage: dto.created_at,
    score: versScoreCentieme(dto.score_anomalie),
    facteurs: [
      dto.id_transaction !== null
        ? `Transaction n° ${dto.id_transaction} à l'origine de l'alerte`
        : dto.id_accesjournal !== null
          ? `Badgeage n° ${dto.id_accesjournal} à l'origine de l'alerte`
          : 'Aucun événement source rattaché',
    ],
    message: `${dto.type_alerte} — gravité ${dto.gravite}${
      source !== null ? ` (événement n° ${source})` : ''
    }`,
    evenementId: source !== null ? String(source) : null,
    traitePar: null,
    commentaire: null,
    dateTraitement: dto.resolved_at,
  };
}

/* ------------------------------------------------------------------ */
/* Journal d'audit                                                      */
/* ------------------------------------------------------------------ */

const ACTIONS_API: Record<string, ActionAudit> = {
  revocation_carte: 'REVOCATION_CARTE',
  traitement_alerte: 'TRAITEMENT_ALERTE',
  octroi_droit_acces: 'MODIFICATION_DROITS',
  badgeage: 'BADGEAGE',
  transaction: 'TRANSACTION',
  connexion: 'CONNEXION',
  deconnexion: 'DECONNEXION',
};

/** Rend lisible le couple avant/après stocké en JSON dans le journal. */
function decrireChangement(
  avant: Record<string, unknown> | null,
  apres: Record<string, unknown> | null,
): string {
  const paires = (o: Record<string, unknown>) =>
    Object.entries(o)
      .map(([cle, valeur]) => `${cle} : ${String(valeur)}`)
      .join(', ');

  if (avant && apres) return `${paires(avant)} → ${paires(apres)}`;
  if (apres) return paires(apres);
  if (avant) return paires(avant);
  return 'Aucune donnée jointe';
}

export function versEntreeAudit(dto: EntreeAuditApi): JournalAudit {
  return {
    id: `API-J${dto.id_audit}`,
    sequence: dto.id_audit,
    horodatage: dto.horodatage,
    acteurId: dto.id_acteur === null ? 'SYSTEME' : String(dto.id_acteur),
    // Le journal stocke l'identifiant de l'acteur, pas son nom : sans
    // route de lecture des employés, seul le rôle est restituable.
    acteurNom: dto.id_acteur === null ? 'Système' : `Employé n° ${dto.id_acteur}`,
    acteurRole: dto.type_acteur === 'systeme_ia' ? 'ADMIN_SECURITE' : versRole(dto.type_acteur as RoleApi),
    action: ACTIONS_API[dto.action] ?? 'EXPORT_DONNEES',
    cible: dto.cible_table
      ? `${dto.cible_table}${dto.id_cible !== null ? ` n° ${dto.id_cible}` : ''}`
      : '—',
    details: decrireChangement(dto.donnees_avant, dto.donnees_apres),
    // Le backend ne journalise pas l'adresse d'origine.
    adresseIp: '—',
    hmacPrecedent: dto.hash_precedent,
    hmac: dto.hash_courant,
  };
}

/* ------------------------------------------------------------------ */
/* Présence                                                             */
/* ------------------------------------------------------------------ */

/**
 * Ramène le niveau de sécurité du serveur (1 à 5) dans l'échelle de
 * l'interface (1 à 4). La salle serveurs est classée 5 en base ; la
 * maquette n'a pas de cran au-dessus de « critique ».
 */
export function versNiveauSecurite(niveau: number): 1 | 2 | 3 | 4 {
  return Math.min(4, Math.max(1, niveau)) as 1 | 2 | 3 | 4;
}

/**
 * Le backend écrit un motif en texte libre (`motif_refus`, posé par le
 * trigger SQL) ; la maquette attend un des six motifs de son enum fermé.
 * Certains cas backend (anti-passback) n'ont aucun équivalent dans cet
 * enum — mieux vaut `null` (motif inconnu affiché tel quel) qu'un motif
 * inventé qui induirait un admin sécurité en erreur sur la vraie cause
 * d'un refus.
 */
const MOTIFS_REFUS_API: Record<string, MotifRefus> = {
  carte_perdue: 'CARTE_INACTIVE',
  carte_revoquee: 'CARTE_INACTIVE',
  carte_suspendue: 'CARTE_INACTIVE',
  carte_expiree: 'CARTE_INACTIVE',
  employe_inactif: 'CARTE_INACTIVE',
  droit_acces_absent_ou_expire: 'HABILITATION_INSUFFISANTE',
};

export function versMotifRefus(motif: string | null): MotifRefus | null {
  if (motif === null) return null;
  return MOTIFS_REFUS_API[motif] ?? null;
}

function versService(departement: string | null): Service {
  return (SERVICES as readonly string[]).includes(departement ?? '')
    ? (departement as Service)
    : 'Production'; // departement est un texte libre côté backend, sans contrainte de valeurs
}

export function versEmploye(dto: EmployeApi): Employe {
  return {
    id: String(dto.id_employe),
    matricule: dto.matricule,
    nom: dto.nom,
    prenom: dto.prenom,
    poste: dto.poste ?? '—',
    service: versService(dto.departement),
    email: dto.email,
    // Le backend ne stocke pas de téléphone.
    telephone: '—',
    role: versRole(dto.role),
    statut: dto.actif ? 'ACTIF' : 'SORTI',
    dateEmbauche: dto.date_embauche,
    // Pas d'horaire théorique en base : le moteur IA local s'en sert pour
    // détecter un retard, ce que l'API ne calcule pas encore.
    horaireDebut: '08:00',
    horaireFin: '17:00',
  };
}

export function versPresenceGlobale(dto: PresenceDetailleeApi): Presence {
  return versPresence(dto, String(dto.id_employe));
}

export function versTransactionGlobale(dto: TransactionDetailleeApi): Transaction {
  return versTransaction(dto, dto.uid, String(dto.id_employe));
}

export function versPresence(dto: PresenceApi, employeId: string): Presence {
  const entree = new Date(dto.heure_entree);
  const sortie = dto.heure_sortie ? new Date(dto.heure_sortie) : null;

  return {
    id: `API-P${dto.id_presence}`,
    employeId,
    date: dto.date_jour,
    heureEntree: dto.heure_entree,
    heureSortie: dto.heure_sortie,
    dureeMinutes: sortie ? Math.round((sortie.getTime() - entree.getTime()) / 60000) : null,
    statut: sortie ? 'TERMINE' : 'PRESENT',
    // Le backend ne connaît pas l'horaire théorique de l'employé, donc
    // ne peut pas qualifier un retard.
    retardMinutes: 0,
  };
}
