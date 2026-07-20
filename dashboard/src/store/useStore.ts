/**
 * État applicatif central.
 *
 * Toutes les opérations métier passent par ce store : il joue le rôle du
 * backend dans la maquette. Un badgeage y suit exactement l'enchaînement
 * du diagramme de séquence — vérification des droits, interrogation du
 * moteur IA, décision, journalisation intègre, notification.
 *
 * Le branchement sur une véritable API se fait en remplaçant le corps de
 * ces actions par des appels HTTP : la signature reste inchangée.
 */

import { create } from 'zustand';
import type {
  AccesJournal,
  ActionAudit,
  AlerteIA,
  Carte,
  Employe,
  JournalAudit,
  NiveauSecurite,
  PointVente,
  Presence,
  Role,
  Session,
  StatutAlerte,
  StatutCarte,
  Toast,
  TonToast,
  Transaction,
  VerificationIntegrite,
  ZoneAcces,
} from '@/types';
import { donneesInitiales } from '@/data/seed';
import {
  analyserBadgeage,
  analyserTransaction,
  graviteDepuisScore,
  type ResultatIA,
} from '@/lib/ai';
import {
  appliquerVerdictIA,
  appliquerVerdictIATransaction,
  evaluerDroitsAcces,
  evaluerPaiement,
  type DecisionAcces,
  type DecisionTransaction,
} from '@/lib/rules';
import { ANCRE_CHAINE, scellerEntree, verifierChaine } from '@/lib/audit';
import { cleJour } from '@/lib/format';
import { MOTIFS_REFUS, MOTIFS_REFUS_TRANSACTION } from '@/types';

/* ------------------------------------------------------------------ */
/* Traces d'exécution — support visuel du diagramme de séquence         */
/* ------------------------------------------------------------------ */

export type ActeurTrace =
  | 'Lecteur RFID'
  | 'Backend'
  | 'Moteur IA'
  | "Journal d'audit"
  | 'Administrateur sécurité'
  | 'Terminal de paiement';

export interface EtapeTrace {
  acteur: ActeurTrace;
  libelle: string;
  statut: 'ok' | 'refus' | 'alerte' | 'info';
}

export interface ResultatBadgeage {
  acces: AccesJournal;
  analyse: ResultatIA;
  decision: DecisionAcces;
  alerte: AlerteIA | null;
  etapes: EtapeTrace[];
}

export interface ResultatPaiement {
  transaction: Transaction;
  analyse: ResultatIA;
  decision: DecisionTransaction;
  alerte: AlerteIA | null;
  etapes: EtapeTrace[];
}

/* ------------------------------------------------------------------ */
/* Forme du store                                                       */
/* ------------------------------------------------------------------ */

interface EtatSmartFactory {
  /* Données */
  employes: Employe[];
  cartes: Carte[];
  zones: ZoneAcces[];
  accesJournal: AccesJournal[];
  transactions: Transaction[];
  presences: Presence[];
  alertes: AlerteIA[];
  journalAudit: JournalAudit[];

  /* Session et interface */
  session: Session | null;
  toasts: Toast[];
  /** Vrai si une entrée d'audit a été falsifiée via l'outil de démonstration. */
  auditFalsifie: boolean;

  /* Authentification */
  connexion: (employeId: string) => void;
  /** Ouvre une session à partir d'une identité authentifiée par l'API. */
  ouvrirSessionDistante: (identite: { employeId: string; nom: string; role: Role }) => void;
  deconnexion: () => void;

  /** Peuple le store avec le jeu de données de la maquette (mode démo). */
  chargerDonneesDemo: () => void;
  /** Peuple le store avec des données récupérées de l'API réelle. */
  chargerDonneesReelles: (donnees: Partial<{
    employes: Employe[];
    cartes: Carte[];
    zones: ZoneAcces[];
    accesJournal: AccesJournal[];
    transactions: Transaction[];
    presences: Presence[];
    alertes: AlerteIA[];
    journalAudit: JournalAudit[];
  }>) => void;

  /* Employés */
  ajouterEmploye: (employe: Omit<Employe, 'id'>) => Employe;
  modifierEmploye: (id: string, patch: Partial<Employe>) => void;

  /* Cartes */
  emettreCarte: (
    employeId: string,
    options: { plafondJournalier: number; niveauHabilitation: NiveauSecurite; soldeInitial: number },
  ) => Carte | null;
  changerStatutCarte: (carteId: string, statut: StatutCarte) => void;
  rechargerCarte: (carteId: string, montant: number) => void;

  /* Zones */
  modifierZone: (id: string, patch: Partial<ZoneAcces>) => void;

  /* Opérations terrain */
  simulerBadgeage: (params: {
    uid: string;
    zoneId: string;
    sens?: 'ENTREE' | 'SORTIE';
    horodatage?: Date;
  }) => ResultatBadgeage;
  simulerPaiement: (params: {
    uid: string;
    pointVente: PointVente;
    montant: number;
    libelle: string;
    horodatage?: Date;
  }) => ResultatPaiement | null;

  /* Alertes */
  traiterAlerte: (id: string, statut: StatutAlerte, commentaire: string) => void;

  /* Audit */
  verifierIntegrite: () => VerificationIntegrite;
  falsifierEntreeAudit: (id: string) => void;
  restaurerJournalAudit: () => void;

  /* Notifications */
  pousserToast: (ton: TonToast, titre: string, message?: string) => void;
  retirerToast: (id: string) => void;
}

/* ------------------------------------------------------------------ */
/* Utilitaires internes                                                 */
/* ------------------------------------------------------------------ */

let compteurId = Date.now();
const prochainId = (prefixe: string) => `${prefixe}${(compteurId += 1)}`;

function genererUid(existants: Set<string>): string {
  for (let essai = 0; essai < 1000; essai += 1) {
    const uid = `04${Array.from({ length: 3 }, () =>
      Math.floor(Math.random() * 256)
        .toString(16)
        .padStart(2, '0'),
    ).join('')}`.toUpperCase();
    if (!existants.has(uid)) return uid;
  }
  // Repli déterministe si l'espace aléatoire est saturé.
  return `04${(existants.size + 1).toString(16).padStart(6, '0')}`.toUpperCase();
}

export const useStore = create<EtatSmartFactory>((set, get) => {
  /**
   * Ajoute une entrée scellée au journal d'audit et renvoie l'état mis à
   * jour. Le HMAC chaîne la nouvelle entrée à la dernière existante.
   */
  function ajouterAudit(
    etat: Pick<EtatSmartFactory, 'journalAudit' | 'session' | 'employes'>,
    action: ActionAudit,
    cible: string,
    details: string,
  ): JournalAudit[] {
    const precedent = etat.journalAudit[etat.journalAudit.length - 1];
    const acteur = etat.session;

    const base: Omit<JournalAudit, 'hmac'> = {
      id: prochainId('J'),
      sequence: (precedent?.sequence ?? 0) + 1,
      horodatage: new Date().toISOString(),
      acteurId: acteur?.employeId ?? 'SYSTEME',
      acteurNom: acteur?.nom ?? 'Système',
      acteurRole: (acteur?.role ?? 'ADMIN_SECURITE') as Role,
      action,
      cible,
      details,
      adresseIp: '10.20.1.42',
      hmacPrecedent: precedent?.hmac ?? ANCRE_CHAINE,
    };

    return [...etat.journalAudit, { ...base, hmac: scellerEntree(base) }];
  }

  return {
    // Vide par défaut : les données de la maquette (donneesInitiales) ne
    // s'affichent que si l'utilisateur choisit explicitement le mode démo
    // (chargerDonneesDemo). Un vrai login hydrate depuis l'API
    // (chargerDonneesReelles) — sinon l'appli montrait toujours le même
    // personnel inventé, connecté ou non.
    employes: [],
    cartes: [],
    zones: [],
    accesJournal: [],
    transactions: [],
    presences: [],
    alertes: [],
    journalAudit: [],
    session: null,
    toasts: [],
    auditFalsifie: false,

    chargerDonneesDemo: () => {
      set({
        employes: donneesInitiales.employes,
        cartes: donneesInitiales.cartes,
        zones: donneesInitiales.zones,
        accesJournal: donneesInitiales.accesJournal,
        transactions: donneesInitiales.transactions,
        presences: donneesInitiales.presences,
        alertes: donneesInitiales.alertes,
        journalAudit: donneesInitiales.journalAudit,
      });
    },

    chargerDonneesReelles: (donnees) => {
      set(donnees);
    },

    /* -------------------------------------------------------------- */
    /* Authentification                                                */
    /* -------------------------------------------------------------- */

    connexion: (employeId) => {
      const etat = get();
      const employe = etat.employes.find((e) => e.id === employeId);
      if (!employe) return;

      const session: Session = {
        employeId: employe.id,
        nom: `${employe.prenom} ${employe.nom}`,
        role: employe.role,
        connecteLe: new Date().toISOString(),
      };

      set({
        session,
        journalAudit: ajouterAudit(
          { ...etat, session },
          'CONNEXION',
          'Console de supervision',
          `Authentification réussie — profil ${employe.role}`,
        ),
      });
    },

    /**
     * L'identité vient du serveur, pas du jeu de données local : le JWT
     * porte l'identifiant et le rôle, et c'est l'API qui a validé le mot
     * de passe. Aucun employé de la maquette n'est consulté ici — le
     * compte peut parfaitement n'exister qu'en base.
     */
    ouvrirSessionDistante: ({ employeId, nom, role }) => {
      const etat = get();
      const session: Session = {
        employeId,
        nom,
        role,
        connecteLe: new Date().toISOString(),
      };

      set({
        session,
        journalAudit: ajouterAudit(
          { ...etat, session },
          'CONNEXION',
          'Console de supervision',
          `Authentification par l’API — profil ${role}`,
        ),
      });
    },

    deconnexion: () => {
      const etat = get();
      if (!etat.session) return;
      set({
        journalAudit: ajouterAudit(
          etat,
          'DECONNEXION',
          'Console de supervision',
          'Fermeture de session',
        ),
        session: null,
      });
    },

    /* -------------------------------------------------------------- */
    /* Employés                                                        */
    /* -------------------------------------------------------------- */

    ajouterEmploye: (donnees) => {
      const etat = get();
      const employe: Employe = { ...donnees, id: prochainId('E') };
      set({
        employes: [...etat.employes, employe],
        journalAudit: ajouterAudit(
          etat,
          'CREATION_EMPLOYE',
          `${employe.prenom} ${employe.nom} (${employe.matricule})`,
          `Création de la fiche employé — service ${employe.service}, poste ${employe.poste}`,
        ),
      });
      return employe;
    },

    modifierEmploye: (id, patch) => {
      const etat = get();
      const employe = etat.employes.find((e) => e.id === id);
      if (!employe) return;

      const champs = Object.keys(patch).join(', ');
      set({
        employes: etat.employes.map((e) => (e.id === id ? { ...e, ...patch } : e)),
        journalAudit: ajouterAudit(
          etat,
          'MODIFICATION_EMPLOYE',
          `${employe.prenom} ${employe.nom} (${employe.matricule})`,
          `Modification des champs : ${champs}`,
        ),
      });
    },

    /* -------------------------------------------------------------- */
    /* Cartes                                                          */
    /* -------------------------------------------------------------- */

    emettreCarte: (employeId, options) => {
      const etat = get();
      const employe = etat.employes.find((e) => e.id === employeId);
      if (!employe) return null;

      const emission = new Date();
      const expiration = new Date(emission);
      expiration.setFullYear(expiration.getFullYear() + 3);

      const carte: Carte = {
        id: prochainId('C'),
        uid: genererUid(new Set(etat.cartes.map((c) => c.uid))),
        employeId,
        statut: 'ACTIVE',
        solde: options.soldeInitial,
        plafondJournalier: options.plafondJournalier,
        dateEmission: emission.toISOString(),
        dateExpiration: expiration.toISOString(),
        niveauHabilitation: options.niveauHabilitation,
        compteurAuth: 0,
        empreinteCle: Array.from({ length: 8 }, () =>
          Math.floor(Math.random() * 256)
            .toString(16)
            .padStart(2, '0'),
        )
          .join('')
          .toUpperCase(),
      };

      set({
        cartes: [...etat.cartes, carte],
        journalAudit: ajouterAudit(
          etat,
          'EMISSION_CARTE',
          `Carte ${carte.uid}`,
          `Émission pour ${employe.prenom} ${employe.nom} — habilitation niveau ${carte.niveauHabilitation}, plafond ${carte.plafondJournalier} F CFA`,
        ),
      });
      return carte;
    },

    changerStatutCarte: (carteId, statut) => {
      const etat = get();
      const carte = etat.cartes.find((c) => c.id === carteId);
      if (!carte) return;
      const employe = etat.employes.find((e) => e.id === carte.employeId);

      const action: ActionAudit =
        statut === 'REVOQUEE'
          ? 'REVOCATION_CARTE'
          : statut === 'ACTIVE'
            ? 'REACTIVATION_CARTE'
            : 'SUSPENSION_CARTE';

      set({
        cartes: etat.cartes.map((c) => (c.id === carteId ? { ...c, statut } : c)),
        journalAudit: ajouterAudit(
          etat,
          action,
          `Carte ${carte.uid}`,
          `Statut porté de ${carte.statut} à ${statut}${
            employe ? ` — porteur : ${employe.prenom} ${employe.nom}` : ''
          }`,
        ),
      });
    },

    rechargerCarte: (carteId, montant) => {
      const etat = get();
      const carte = etat.cartes.find((c) => c.id === carteId);
      if (!carte || montant <= 0) return;

      const soldeApres = carte.solde + montant;
      const transaction: Transaction = {
        id: prochainId('T'),
        reference: `TRX${new Date().getFullYear()}${String(etat.transactions.length + 1).padStart(6, '0')}`,
        carteUid: carte.uid,
        employeId: carte.employeId,
        type: 'RECHARGE',
        montant,
        soldeApres,
        pointVente: 'GUICHET',
        terminalId: 'GUI-001',
        horodatage: new Date().toISOString(),
        statut: 'VALIDEE',
        motifRefus: null,
        libelle: 'Rechargement du porte-monnaie',
        scoreIA: 0,
      };

      set({
        cartes: etat.cartes.map((c) =>
          c.id === carteId ? { ...c, solde: soldeApres } : c,
        ),
        transactions: [transaction, ...etat.transactions],
        journalAudit: ajouterAudit(
          etat,
          'RECHARGE_CARTE',
          `Carte ${carte.uid}`,
          `Rechargement de ${montant} F CFA — nouveau solde ${soldeApres} F CFA`,
        ),
      });
    },

    /* -------------------------------------------------------------- */
    /* Zones                                                           */
    /* -------------------------------------------------------------- */

    modifierZone: (id, patch) => {
      const etat = get();
      const zone = etat.zones.find((z) => z.id === id);
      if (!zone) return;

      const droitsModifies =
        patch.servicesAutorises !== undefined || patch.niveauSecurite !== undefined;

      set({
        zones: etat.zones.map((z) => (z.id === id ? { ...z, ...patch } : z)),
        journalAudit: ajouterAudit(
          etat,
          droitsModifies ? 'MODIFICATION_DROITS' : 'MODIFICATION_ZONE',
          `Zone ${zone.code} — ${zone.nom}`,
          droitsModifies
            ? `Droits d'accès modifiés : niveau ${patch.niveauSecurite ?? zone.niveauSecurite}, services autorisés ${(patch.servicesAutorises ?? zone.servicesAutorises).join(', ') || 'tous'}`
            : `Paramètres de zone modifiés : ${Object.keys(patch).join(', ')}`,
        ),
      });
    },

    /* -------------------------------------------------------------- */
    /* Badgeage — enchaînement du diagramme de séquence                */
    /* -------------------------------------------------------------- */

    simulerBadgeage: ({ uid, zoneId, sens = 'ENTREE', horodatage = new Date() }) => {
      const etat = get();
      const zone = etat.zones.find((z) => z.id === zoneId)!;
      const carte = etat.cartes.find((c) => c.uid === uid) ?? null;
      const employe = carte
        ? (etat.employes.find((e) => e.id === carte.employeId) ?? null)
        : null;

      const etapes: EtapeTrace[] = [
        {
          acteur: 'Lecteur RFID',
          libelle: `Carte ${uid} présentée au lecteur ${zone.lecteurId} (${zone.nom})`,
          statut: 'info',
        },
        {
          acteur: 'Backend',
          libelle: 'Réception de l’UID, de l’identifiant de zone et de l’horodatage',
          statut: 'info',
        },
      ];

      // 1. Vérification des droits statiques attachés à la carte.
      const droits = evaluerDroitsAcces(carte, employe, zone, horodatage);
      etapes.push({
        acteur: 'Backend',
        libelle: droits.autorise
          ? 'Droits d’accès de la carte vérifiés : conformes'
          : `Droits d’accès refusés — ${MOTIFS_REFUS[droits.motif!]}`,
        statut: droits.autorise ? 'ok' : 'refus',
      });

      // 2. Analyse comportementale, uniquement si les droits sont valides.
      const historique = etat.accesJournal
        .filter((a) => a.carteUid === uid)
        .slice(0, 20);

      const analyse = droits.autorise
        ? analyserBadgeage({ employe, carte, zone, horodatage, historique, zones: etat.zones })
        : { score: 0, facteurs: [], anomalie: false, typeAlerte: null };

      if (droits.autorise) {
        etapes.push({
          acteur: 'Moteur IA',
          libelle: `Analyse du contexte (horaire, fréquence, trajectoire) — score d’anomalie ${analyse.score}/100`,
          statut: analyse.anomalie ? 'alerte' : 'ok',
        });
      }

      const decision = appliquerVerdictIA(droits, analyse.score);

      // 3. Journalisation de la tentative.
      const acces: AccesJournal = {
        id: prochainId('A'),
        carteUid: uid,
        employeId: employe?.id ?? null,
        zoneId,
        horodatage: horodatage.toISOString(),
        resultat: decision.autorise ? 'AUTORISE' : 'REFUSE',
        motifRefus: decision.motif,
        sens,
        scoreIA: analyse.score,
        lecteurId: zone.lecteurId,
      };

      // 4. Levée d'alerte si le moteur a détecté une anomalie.
      let alerte: AlerteIA | null = null;
      if (analyse.anomalie && analyse.typeAlerte && employe) {
        alerte = {
          id: prochainId('AL'),
          type: analyse.typeAlerte,
          gravite: graviteDepuisScore(analyse.score),
          statut: 'NOUVELLE',
          employeId: employe.id,
          carteUid: uid,
          zoneId,
          horodatage: horodatage.toISOString(),
          score: analyse.score,
          facteurs: analyse.facteurs,
          message: `Badgeage anormal de ${employe.prenom} ${employe.nom} en ${zone.nom}`,
          evenementId: acces.id,
          traitePar: null,
          commentaire: null,
          dateTraitement: null,
        };
        etapes.push({
          acteur: 'Moteur IA',
          libelle: `Anomalie confirmée — alerte ${analyse.typeAlerte} de gravité ${alerte.gravite}`,
          statut: 'alerte',
        });
      }

      // 5. Trace intègre de l'événement sensible.
      const details = decision.autorise
        ? `Accès autorisé en ${zone.nom} — score IA ${analyse.score}/100`
        : `Accès refusé en ${zone.nom} (${MOTIFS_REFUS[decision.motif!]}) — score IA ${analyse.score}/100`;

      const journalAudit = ajouterAudit(
        etat,
        'BADGEAGE',
        `${zone.nom} — carte ${uid}`,
        details,
      );

      etapes.push({
        acteur: "Journal d'audit",
        libelle: `Événement scellé par HMAC-SHA256 et chaîné à l’entrée n° ${journalAudit[journalAudit.length - 1].sequence - 1}`,
        statut: 'ok',
      });

      if (alerte) {
        etapes.push({
          acteur: 'Administrateur sécurité',
          libelle: 'Notification de l’alerte dans la file de traitement',
          statut: 'alerte',
        });
      }

      etapes.push({
        acteur: 'Lecteur RFID',
        libelle: decision.autorise
          ? 'Ouverture du tourniquet — accès accordé'
          : 'Accès refusé, message affiché au porteur',
        statut: decision.autorise ? 'ok' : 'refus',
      });

      // 6. Mise à jour de l'état : accès, alerte, compteur anti-clonage,
      //    et pointage de présence quand le badgeage a lieu à l'accueil.
      const presences = majPresence(etat.presences, acces, zone, employe);

      set({
        accesJournal: [acces, ...etat.accesJournal],
        alertes: alerte ? [alerte, ...etat.alertes] : etat.alertes,
        cartes: etat.cartes.map((c) =>
          c.uid === uid ? { ...c, compteurAuth: c.compteurAuth + 1 } : c,
        ),
        journalAudit,
        presences,
      });

      return { acces, analyse, decision, alerte, etapes };
    },

    /* -------------------------------------------------------------- */
    /* Paiement                                                        */
    /* -------------------------------------------------------------- */

    simulerPaiement: ({ uid, pointVente, montant, libelle, horodatage = new Date() }) => {
      const etat = get();
      const carte = etat.cartes.find((c) => c.uid === uid);
      if (!carte) return null;
      const employe = etat.employes.find((e) => e.id === carte.employeId);
      if (!employe) return null;

      const etapes: EtapeTrace[] = [
        {
          acteur: 'Terminal de paiement',
          libelle: `Carte ${uid} présentée — demande de débit de ${montant} F CFA`,
          statut: 'info',
        },
      ];

      const debutJour = new Date(horodatage);
      debutJour.setHours(0, 0, 0, 0);
      const cumulJournalier = etat.transactions
        .filter(
          (t) =>
            t.carteUid === uid &&
            t.type === 'PAIEMENT' &&
            t.statut === 'VALIDEE' &&
            new Date(t.horodatage) >= debutJour,
        )
        .reduce((somme, t) => somme + t.montant, 0);

      const controle = evaluerPaiement(carte, montant, cumulJournalier, horodatage);
      etapes.push({
        acteur: 'Backend',
        libelle: controle.autorise
          ? `Solde et plafond vérifiés — disponible ${carte.solde} F CFA, cumul du jour ${cumulJournalier} F CFA`
          : `Contrôle monétique en échec — ${MOTIFS_REFUS_TRANSACTION[controle.motif!]}`,
        statut: controle.autorise ? 'ok' : 'refus',
      });

      const historique = etat.transactions.filter((t) => t.carteUid === uid).slice(0, 30);
      const analyse = controle.autorise
        ? analyserTransaction({ employe, carte, montant, pointVente, horodatage, historique })
        : { score: 0, facteurs: [], anomalie: false, typeAlerte: null };

      if (controle.autorise) {
        etapes.push({
          acteur: 'Moteur IA',
          libelle: `Analyse du profil de dépense — score d’anomalie ${analyse.score}/100`,
          statut: analyse.anomalie ? 'alerte' : 'ok',
        });
      }

      const decision = appliquerVerdictIATransaction(controle, analyse.score);
      const validee = decision.autorise;
      const soldeApres = validee ? carte.solde - montant : carte.solde;

      const transaction: Transaction = {
        id: prochainId('T'),
        reference: `TRX${horodatage.getFullYear()}${String(etat.transactions.length + 1).padStart(6, '0')}`,
        carteUid: uid,
        employeId: employe.id,
        type: 'PAIEMENT',
        montant,
        soldeApres,
        pointVente,
        terminalId: `TPE-00${(etat.transactions.length % 6) + 1}`,
        horodatage: horodatage.toISOString(),
        statut: validee ? 'VALIDEE' : 'REFUSEE',
        motifRefus: decision.motif,
        libelle,
        scoreIA: analyse.score,
      };

      let alerte: AlerteIA | null = null;
      if (analyse.anomalie) {
        alerte = {
          id: prochainId('AL'),
          type: 'TRANSACTION_SUSPECTE',
          gravite: graviteDepuisScore(analyse.score),
          statut: 'NOUVELLE',
          employeId: employe.id,
          carteUid: uid,
          zoneId: null,
          horodatage: horodatage.toISOString(),
          score: analyse.score,
          facteurs: analyse.facteurs,
          message: `Paiement suspect de ${montant} F CFA par ${employe.prenom} ${employe.nom}`,
          evenementId: transaction.id,
          traitePar: null,
          commentaire: null,
          dateTraitement: null,
        };
        etapes.push({
          acteur: 'Moteur IA',
          libelle: `Anomalie confirmée — alerte TRANSACTION_SUSPECTE de gravité ${alerte.gravite}`,
          statut: 'alerte',
        });
      }

      const journalAudit = ajouterAudit(
        etat,
        'TRANSACTION',
        `${libelle} — carte ${uid}`,
        validee
          ? `Paiement de ${montant} F CFA validé (${pointVente}) — solde restant ${soldeApres} F CFA`
          : `Paiement de ${montant} F CFA refusé (${MOTIFS_REFUS_TRANSACTION[decision.motif!]})`,
      );

      etapes.push({
        acteur: "Journal d'audit",
        libelle: 'Transaction scellée par HMAC-SHA256 dans la piste d’audit',
        statut: 'ok',
      });

      etapes.push({
        acteur: 'Terminal de paiement',
        libelle: validee
          ? `Paiement accepté — nouveau solde ${soldeApres} F CFA`
          : 'Paiement refusé, message affiché au porteur',
        statut: validee ? 'ok' : 'refus',
      });

      set({
        transactions: [transaction, ...etat.transactions],
        cartes: validee
          ? etat.cartes.map((c) => (c.uid === uid ? { ...c, solde: soldeApres } : c))
          : etat.cartes,
        alertes: alerte ? [alerte, ...etat.alertes] : etat.alertes,
        journalAudit,
      });

      return { transaction, analyse, decision, alerte, etapes };
    },

    /* -------------------------------------------------------------- */
    /* Alertes                                                         */
    /* -------------------------------------------------------------- */

    traiterAlerte: (id, statut, commentaire) => {
      const etat = get();
      const alerte = etat.alertes.find((a) => a.id === id);
      if (!alerte) return;

      set({
        alertes: etat.alertes.map((a) =>
          a.id === id
            ? {
                ...a,
                statut,
                commentaire,
                traitePar: etat.session?.nom ?? 'Système',
                dateTraitement: new Date().toISOString(),
              }
            : a,
        ),
        journalAudit: ajouterAudit(
          etat,
          'TRAITEMENT_ALERTE',
          `Alerte ${alerte.id} — ${alerte.type}`,
          `Alerte classée « ${statut} »${commentaire ? ` — ${commentaire}` : ''}`,
        ),
      });
    },

    /* -------------------------------------------------------------- */
    /* Audit                                                           */
    /* -------------------------------------------------------------- */

    verifierIntegrite: () => verifierChaine(get().journalAudit),

    /**
     * Outil de démonstration : modifie le contenu d'une entrée sans
     * recalculer son sceau. La vérification d'intégrité doit alors
     * détecter l'altération et désigner l'entrée fautive.
     */
    falsifierEntreeAudit: (id) => {
      const etat = get();
      set({
        auditFalsifie: true,
        journalAudit: etat.journalAudit.map((e) =>
          e.id === id
            ? { ...e, details: `${e.details} [contenu altéré après enregistrement]` }
            : e,
        ),
      });
    },

    restaurerJournalAudit: () => {
      set({ journalAudit: donneesInitiales.journalAudit, auditFalsifie: false });
    },

    /* -------------------------------------------------------------- */
    /* Notifications                                                   */
    /* -------------------------------------------------------------- */

    pousserToast: (ton, titre, message) => {
      const toast: Toast = { id: prochainId('TO'), ton, titre, message };
      set({ toasts: [...get().toasts, toast] });
      setTimeout(() => get().retirerToast(toast.id), 4500);
    },

    retirerToast: (id) => {
      set({ toasts: get().toasts.filter((t) => t.id !== id) });
    },
  };
});

/* ------------------------------------------------------------------ */
/* Pointage automatique adossé au badgeage à l'accueil                  */
/* ------------------------------------------------------------------ */

function majPresence(
  presences: Presence[],
  acces: AccesJournal,
  zone: ZoneAcces,
  employe: Employe | null,
): Presence[] {
  // Seuls les passages autorisés à l'accueil font foi pour le pointage.
  if (!employe || acces.resultat !== 'AUTORISE' || zone.niveauSecurite !== 1) {
    return presences;
  }

  const jour = cleJour(acces.horodatage);
  const existante = presences.find((p) => p.employeId === employe.id && p.date === jour);

  if (!existante) {
    return [
      {
        id: `P${employe.id}-${jour}`,
        employeId: employe.id,
        date: jour,
        heureEntree: acces.horodatage,
        heureSortie: null,
        dureeMinutes: null,
        statut: 'PRESENT',
        retardMinutes: 0,
      },
      ...presences,
    ];
  }

  if (acces.sens === 'SORTIE' && existante.heureEntree) {
    const duree = Math.round(
      (new Date(acces.horodatage).getTime() - new Date(existante.heureEntree).getTime()) /
        60000,
    );
    return presences.map((p) =>
      p.id === existante.id
        ? { ...p, heureSortie: acces.horodatage, dureeMinutes: duree, statut: 'TERMINE' }
        : p,
    );
  }

  return presences;
}
