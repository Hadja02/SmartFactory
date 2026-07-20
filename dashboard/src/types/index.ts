/**
 * Modèle de données du Smart Factory.
 *
 * Reprend les huit entités du modèle entité-association du document de
 * conception : EMPLOYE, CARTE, ZONEACCES, ACCESJOURNAL, TRANSACTION,
 * PRESENCE, ALERTEIA et JOURNALAUDIT.
 */

/* ------------------------------------------------------------------ */
/* Acteurs et rôles                                                     */
/* ------------------------------------------------------------------ */

/** Les trois acteurs humains du diagramme de cas d'utilisation. */
export const ROLES = {
  EMPLOYE: 'EMPLOYE',
  SUPERVISEUR: 'SUPERVISEUR',
  ADMIN_SECURITE: 'ADMIN_SECURITE',
} as const;

export type Role = (typeof ROLES)[keyof typeof ROLES];

export const ROLE_LABELS: Record<Role, string> = {
  EMPLOYE: 'Employé',
  SUPERVISEUR: 'Superviseur',
  ADMIN_SECURITE: 'Administrateur sécurité',
};

/* ------------------------------------------------------------------ */
/* EMPLOYE                                                              */
/* ------------------------------------------------------------------ */

export type StatutEmploye = 'ACTIF' | 'SUSPENDU' | 'SORTI';

export interface Employe {
  id: string;
  matricule: string;
  nom: string;
  prenom: string;
  poste: string;
  service: Service;
  email: string;
  telephone: string;
  role: Role;
  statut: StatutEmploye;
  dateEmbauche: string; // ISO
  /** Plage horaire habituelle, sert de référence au moteur IA. */
  horaireDebut: string; // "08:00"
  horaireFin: string; // "17:00"
}

export const SERVICES = [
  'Production',
  'Maintenance',
  'Qualité',
  'Logistique',
  'Informatique',
  'Sécurité',
  'Ressources humaines',
  'Direction',
] as const;

export type Service = (typeof SERVICES)[number];

/* ------------------------------------------------------------------ */
/* CARTE                                                                */
/* ------------------------------------------------------------------ */

export type StatutCarte = 'ACTIVE' | 'SUSPENDUE' | 'REVOQUEE' | 'PERDUE';

export interface Carte {
  id: string;
  /** UID RFID/NFC lu par le terminal (ISO 14443, 4 octets en hexa). */
  uid: string;
  employeId: string;
  statut: StatutCarte;
  /** Solde du porte-monnaie électronique, en francs CFA. */
  solde: number;
  plafondJournalier: number;
  dateEmission: string; // ISO
  dateExpiration: string; // ISO
  /** Niveau d'habilitation maximal accessible avec cette carte. */
  niveauHabilitation: NiveauSecurite;
  /** Compteur anti-clonage : incrémenté à chaque authentification. */
  compteurAuth: number;
  /** Empreinte de la clé de la carte dans la PKI. */
  empreinteCle: string;
}

/* ------------------------------------------------------------------ */
/* ZONEACCES                                                            */
/* ------------------------------------------------------------------ */

/** Niveau de sécurité d'une zone : 1 (ouvert) à 4 (critique). */
export type NiveauSecurite = 1 | 2 | 3 | 4;

export const NIVEAUX_SECURITE: Record<
  NiveauSecurite,
  { libelle: string; description: string }
> = {
  1: { libelle: 'Public', description: 'Accès libre à tout le personnel' },
  2: { libelle: 'Restreint', description: 'Réservé aux services concernés' },
  3: { libelle: 'Sensible', description: 'Habilitation nominative requise' },
  4: {
    libelle: 'Critique',
    description: 'Double validation et traçabilité renforcée',
  },
};

export interface ZoneAcces {
  id: string;
  code: string;
  nom: string;
  batiment: string;
  niveauSecurite: NiveauSecurite;
  /** Services autorisés d'office dans cette zone. */
  servicesAutorises: Service[];
  /** Plage horaire d'ouverture de la zone. */
  ouvertureDebut: string; // "06:00"
  ouvertureFin: string; // "22:00"
  capaciteMax: number;
  /** Identifiant du lecteur RFID installé à l'entrée. */
  lecteurId: string;
}

/* ------------------------------------------------------------------ */
/* ACCESJOURNAL                                                         */
/* ------------------------------------------------------------------ */

export type ResultatAcces = 'AUTORISE' | 'REFUSE';

export type MotifRefus =
  | 'CARTE_INACTIVE'
  | 'HABILITATION_INSUFFISANTE'
  | 'HORS_HORAIRE_ZONE'
  | 'ANOMALIE_IA'
  | 'CARTE_INCONNUE'
  | 'SERVICE_NON_AUTORISE';

export const MOTIFS_REFUS: Record<MotifRefus, string> = {
  CARTE_INACTIVE: 'Carte suspendue, révoquée ou expirée',
  HABILITATION_INSUFFISANTE: 'Niveau d’habilitation insuffisant pour la zone',
  HORS_HORAIRE_ZONE: 'Badgeage hors des horaires d’ouverture de la zone',
  ANOMALIE_IA: 'Anomalie comportementale détectée par le moteur IA',
  CARTE_INCONNUE: 'UID non reconnu par le système',
  SERVICE_NON_AUTORISE: 'Service de l’employé non autorisé dans la zone',
};

export type SensPassage = 'ENTREE' | 'SORTIE';

export interface AccesJournal {
  id: string;
  carteUid: string;
  employeId: string | null;
  zoneId: string;
  horodatage: string; // ISO
  resultat: ResultatAcces;
  motifRefus: MotifRefus | null;
  sens: SensPassage;
  /** Score d'anomalie renvoyé par le moteur IA, de 0 à 100. */
  scoreIA: number;
  lecteurId: string;
}

/* ------------------------------------------------------------------ */
/* TRANSACTION                                                          */
/* ------------------------------------------------------------------ */

export type TypeTransaction = 'PAIEMENT' | 'RECHARGE' | 'REMBOURSEMENT';

export type PointVente = 'CANTINE' | 'DISTRIBUTEUR' | 'BOUTIQUE' | 'GUICHET';

export const POINTS_VENTE: Record<PointVente, string> = {
  CANTINE: 'Cantine',
  DISTRIBUTEUR: 'Distributeur automatique',
  BOUTIQUE: 'Boutique interne',
  GUICHET: 'Guichet de recharge',
};

export type StatutTransaction = 'VALIDEE' | 'REFUSEE' | 'EN_ATTENTE';

export type MotifRefusTransaction =
  | 'SOLDE_INSUFFISANT'
  | 'PLAFOND_DEPASSE'
  | 'CARTE_INACTIVE'
  | 'ANOMALIE_IA';

export const MOTIFS_REFUS_TRANSACTION: Record<MotifRefusTransaction, string> = {
  SOLDE_INSUFFISANT: 'Solde du porte-monnaie insuffisant',
  PLAFOND_DEPASSE: 'Plafond journalier de dépense dépassé',
  CARTE_INACTIVE: 'Carte suspendue, révoquée ou expirée',
  ANOMALIE_IA: 'Transaction jugée suspecte par le moteur IA',
};

export interface Transaction {
  id: string;
  reference: string;
  carteUid: string;
  employeId: string;
  type: TypeTransaction;
  /** Montant en francs CFA, toujours positif. */
  montant: number;
  soldeApres: number;
  pointVente: PointVente;
  terminalId: string;
  horodatage: string; // ISO
  statut: StatutTransaction;
  motifRefus: MotifRefusTransaction | null;
  libelle: string;
  scoreIA: number;
}

/* ------------------------------------------------------------------ */
/* PRESENCE                                                             */
/* ------------------------------------------------------------------ */

export type StatutPresence = 'PRESENT' | 'TERMINE' | 'ABSENT' | 'RETARD';

export interface Presence {
  id: string;
  employeId: string;
  date: string; // "2026-07-18"
  heureEntree: string | null; // ISO
  heureSortie: string | null; // ISO
  /** Durée travaillée en minutes, calculée à la sortie. */
  dureeMinutes: number | null;
  statut: StatutPresence;
  retardMinutes: number;
}

/* ------------------------------------------------------------------ */
/* ALERTEIA                                                             */
/* ------------------------------------------------------------------ */

export type TypeAlerte =
  | 'BADGEAGE_HORS_HORAIRE'
  | 'USURPATION_SUSPECTEE'
  | 'FREQUENCE_ANORMALE'
  | 'DEPLACEMENT_IMPOSSIBLE'
  | 'TRANSACTION_SUSPECTE'
  | 'TENTATIVES_REPETEES'
  | 'CLONAGE_SUSPECTE';

export const TYPES_ALERTE: Record<
  TypeAlerte,
  { libelle: string; description: string }
> = {
  BADGEAGE_HORS_HORAIRE: {
    libelle: 'Badgeage hors horaire',
    description:
      'Accès tenté en dehors de la plage horaire habituelle de l’employé',
  },
  USURPATION_SUSPECTEE: {
    libelle: 'Usurpation suspectée',
    description:
      'Le profil d’usage de la carte ne correspond plus à celui de son porteur',
  },
  FREQUENCE_ANORMALE: {
    libelle: 'Fréquence anormale',
    description: 'Nombre de badgeages très supérieur à l’habitude sur la période',
  },
  DEPLACEMENT_IMPOSSIBLE: {
    libelle: 'Déplacement impossible',
    description:
      'Deux badgeages trop rapprochés dans des zones physiquement éloignées',
  },
  TRANSACTION_SUSPECTE: {
    libelle: 'Transaction suspecte',
    description: 'Montant ou cadence de paiement hors du profil de dépense',
  },
  TENTATIVES_REPETEES: {
    libelle: 'Tentatives répétées',
    description: 'Plusieurs refus consécutifs sur la même carte',
  },
  CLONAGE_SUSPECTE: {
    libelle: 'Clonage suspecté',
    description:
      'Incohérence du compteur d’authentification : carte possiblement dupliquée',
  },
};

export type Gravite = 'FAIBLE' | 'MOYENNE' | 'ELEVEE' | 'CRITIQUE';

export type StatutAlerte = 'NOUVELLE' | 'EN_COURS' | 'RESOLUE' | 'FAUX_POSITIF';

export interface AlerteIA {
  id: string;
  type: TypeAlerte;
  gravite: Gravite;
  statut: StatutAlerte;
  employeId: string | null;
  carteUid: string | null;
  zoneId: string | null;
  horodatage: string; // ISO
  /** Score de confiance du modèle, de 0 à 100. */
  score: number;
  /** Explication lisible des facteurs ayant déclenché l'alerte. */
  facteurs: string[];
  message: string;
  /** Référence de l'événement source (accès ou transaction). */
  evenementId: string | null;
  traitePar: string | null;
  commentaire: string | null;
  dateTraitement: string | null;
}

/* ------------------------------------------------------------------ */
/* JOURNALAUDIT                                                         */
/* ------------------------------------------------------------------ */

export type ActionAudit =
  | 'CONNEXION'
  | 'DECONNEXION'
  | 'CREATION_EMPLOYE'
  | 'MODIFICATION_EMPLOYE'
  | 'EMISSION_CARTE'
  | 'SUSPENSION_CARTE'
  | 'REVOCATION_CARTE'
  | 'REACTIVATION_CARTE'
  | 'RECHARGE_CARTE'
  | 'MODIFICATION_ZONE'
  | 'MODIFICATION_DROITS'
  | 'TRAITEMENT_ALERTE'
  | 'BADGEAGE'
  | 'TRANSACTION'
  | 'EXPORT_DONNEES'
  | 'ROTATION_CLE';

export const ACTIONS_AUDIT: Record<ActionAudit, string> = {
  CONNEXION: 'Connexion',
  DECONNEXION: 'Déconnexion',
  CREATION_EMPLOYE: 'Création d’employé',
  MODIFICATION_EMPLOYE: 'Modification d’employé',
  EMISSION_CARTE: 'Émission de carte',
  SUSPENSION_CARTE: 'Suspension de carte',
  REVOCATION_CARTE: 'Révocation de carte',
  REACTIVATION_CARTE: 'Réactivation de carte',
  RECHARGE_CARTE: 'Recharge de carte',
  MODIFICATION_ZONE: 'Modification de zone',
  MODIFICATION_DROITS: 'Modification des droits',
  TRAITEMENT_ALERTE: 'Traitement d’alerte',
  BADGEAGE: 'Badgeage',
  TRANSACTION: 'Transaction',
  EXPORT_DONNEES: 'Export de données',
  ROTATION_CLE: 'Rotation de clé',
};

/**
 * Entrée du journal d'audit intègre.
 *
 * Chaque entrée est chaînée à la précédente : le HMAC-SHA256 couvre le
 * contenu de l'entrée **et** le HMAC précédent. Modifier ou supprimer une
 * entrée casse donc toute la chaîne en aval, ce qui rend l'altération
 * détectable (non-répudiation).
 */
export interface JournalAudit {
  id: string;
  sequence: number;
  horodatage: string; // ISO
  acteurId: string;
  acteurNom: string;
  acteurRole: Role;
  action: ActionAudit;
  cible: string;
  details: string;
  adresseIp: string;
  /** HMAC de l'entrée précédente, chaînage de la piste d'audit. */
  hmacPrecedent: string;
  /** HMAC-SHA256 de cette entrée. */
  hmac: string;
}

/** Résultat de la vérification d'intégrité de la chaîne d'audit. */
export interface VerificationIntegrite {
  valide: boolean;
  entreesVerifiees: number;
  premiereEntreeInvalide: number | null;
  message: string;
}

/* ------------------------------------------------------------------ */
/* Session                                                              */
/* ------------------------------------------------------------------ */

export interface Session {
  employeId: string;
  nom: string;
  role: Role;
  connecteLe: string; // ISO
}

/* ------------------------------------------------------------------ */
/* Notifications d'interface                                            */
/* ------------------------------------------------------------------ */

export type TonToast = 'succes' | 'erreur' | 'info' | 'attention';

export interface Toast {
  id: string;
  ton: TonToast;
  titre: string;
  message?: string;
}
