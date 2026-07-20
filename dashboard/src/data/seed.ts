/**
 * Jeu de données de démonstration.
 *
 * Les événements sont générés chronologiquement puis passés dans le *vrai*
 * moteur IA (`analyserBadgeage`) : les alertes de l'historique sont donc
 * exactement celles que produirait le simulateur de terminal sur les mêmes
 * entrées. Aucune alerte n'est écrite « en dur ».
 *
 * Le générateur est déterministe (PRNG à graine fixe) pour que la démo
 * soit reproductible d'une session à l'autre.
 */

import type {
  AccesJournal,
  AlerteIA,
  Carte,
  Employe,
  JournalAudit,
  NiveauSecurite,
  PointVente,
  Presence,
  Service,
  Transaction,
  ZoneAcces,
} from '@/types';
import { analyserBadgeage, analyserTransaction, graviteDepuisScore } from '@/lib/ai';
import {
  appliquerVerdictIA,
  appliquerVerdictIATransaction,
  evaluerDroitsAcces,
  evaluerPaiement,
} from '@/lib/rules';
import { ANCRE_CHAINE, scellerEntree } from '@/lib/audit';
import { cleJour, heureEnMinutes } from '@/lib/format';

/* ------------------------------------------------------------------ */
/* Générateur pseudo-aléatoire déterministe (mulberry32)                */
/* ------------------------------------------------------------------ */

function creerAleatoire(graine: number) {
  let etat = graine >>> 0;
  return function suivant(): number {
    etat = (etat + 0x6d2b79f5) >>> 0;
    let t = etat;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const alea = creerAleatoire(20260718);

const entre = (min: number, max: number) => min + alea() * (max - min);
const entier = (min: number, max: number) => Math.floor(entre(min, max + 1));
const piocher = <T>(liste: readonly T[]): T => liste[entier(0, liste.length - 1)];

/* ------------------------------------------------------------------ */
/* Référentiels                                                         */
/* ------------------------------------------------------------------ */

const PRENOMS_H = [
  'Mamadou', 'Ousmane', 'Ibrahima', 'Cheikh', 'Modou', 'Alioune', 'Abdoulaye',
  'Serigne', 'Babacar', 'Moussa', 'Lamine', 'Pape', 'Idrissa', 'Souleymane',
];
const PRENOMS_F = [
  'Aminata', 'Fatou', 'Awa', 'Khadija', 'Ndeye', 'Mariama', 'Coumba', 'Adama',
  'Bineta', 'Sokhna', 'Rokhaya', 'Astou', 'Dieynaba', 'Seynabou',
];
const NOMS = [
  'Diop', 'Ndiaye', 'Fall', 'Sow', 'Ba', 'Diallo', 'Gueye', 'Sarr', 'Faye',
  'Mbaye', 'Cissé', 'Sy', 'Thiam', 'Camara', 'Diouf', 'Seck', 'Niang', 'Bâ',
];

const POSTES: Record<Service, string[]> = {
  Production: ['Opérateur de ligne', 'Chef d’équipe', 'Régleur machine', 'Conducteur de ligne'],
  Maintenance: ['Technicien de maintenance', 'Électromécanicien', 'Responsable maintenance'],
  Qualité: ['Contrôleur qualité', 'Ingénieur qualité', 'Auditeur interne'],
  Logistique: ['Magasinier', 'Cariste', 'Responsable logistique'],
  Informatique: ['Administrateur système', 'Développeur', 'Technicien support'],
  Sécurité: ['Agent de sécurité', 'Responsable sûreté', 'Analyste SOC'],
  'Ressources humaines': ['Gestionnaire RH', 'Chargé de recrutement'],
  Direction: ['Directeur de site', 'Directeur technique'],
};

/* ------------------------------------------------------------------ */
/* Zones                                                                */
/* ------------------------------------------------------------------ */

const definitionsZones: Array<
  Omit<ZoneAcces, 'id' | 'lecteurId'> & { id: string }
> = [
  {
    id: 'Z01', code: 'ACC-A', nom: 'Accueil principal', batiment: 'Bâtiment A',
    niveauSecurite: 1, servicesAutorises: [], ouvertureDebut: '05:30',
    ouvertureFin: '22:30', capaciteMax: 200,
  },
  {
    id: 'Z02', code: 'CAN-A', nom: 'Cantine', batiment: 'Bâtiment A',
    niveauSecurite: 1, servicesAutorises: [], ouvertureDebut: '06:00',
    ouvertureFin: '21:00', capaciteMax: 150,
  },
  {
    id: 'Z03', code: 'ADM-A', nom: 'Bureaux administratifs', batiment: 'Bâtiment A',
    niveauSecurite: 2,
    servicesAutorises: ['Ressources humaines', 'Direction', 'Informatique', 'Qualité'],
    ouvertureDebut: '07:00', ouvertureFin: '20:00', capaciteMax: 60,
  },
  {
    id: 'Z04', code: 'ASS-B', nom: 'Atelier d’assemblage', batiment: 'Bâtiment B',
    niveauSecurite: 2, servicesAutorises: ['Production', 'Maintenance', 'Qualité'],
    ouvertureDebut: '05:00', ouvertureFin: '23:00', capaciteMax: 120,
  },
  {
    id: 'Z05', code: 'PRD-B', nom: 'Ligne de production 1', batiment: 'Bâtiment B',
    niveauSecurite: 2, servicesAutorises: ['Production', 'Maintenance'],
    ouvertureDebut: '05:00', ouvertureFin: '23:00', capaciteMax: 80,
  },
  {
    id: 'Z06', code: 'QUA-B', nom: 'Laboratoire qualité', batiment: 'Bâtiment B',
    niveauSecurite: 3, servicesAutorises: ['Qualité', 'Direction'],
    ouvertureDebut: '07:00', ouvertureFin: '19:00', capaciteMax: 20,
  },
  {
    id: 'Z07', code: 'LOG-C', nom: 'Entrepôt logistique', batiment: 'Bâtiment C',
    niveauSecurite: 2, servicesAutorises: ['Logistique', 'Production'],
    ouvertureDebut: '06:00', ouvertureFin: '21:00', capaciteMax: 50,
  },
  {
    id: 'Z08', code: 'HTA-C', nom: 'Local technique haute tension', batiment: 'Bâtiment C',
    niveauSecurite: 4, servicesAutorises: ['Maintenance'],
    ouvertureDebut: '08:00', ouvertureFin: '17:00', capaciteMax: 6,
  },
  {
    id: 'Z09', code: 'CMD-D', nom: 'Poste de commande', batiment: 'Bâtiment D',
    niveauSecurite: 3, servicesAutorises: ['Production', 'Direction', 'Sécurité'],
    ouvertureDebut: '06:00', ouvertureFin: '22:00', capaciteMax: 15,
  },
  {
    id: 'Z10', code: 'SRV-D', nom: 'Salle serveurs', batiment: 'Bâtiment D',
    niveauSecurite: 4, servicesAutorises: ['Informatique', 'Sécurité'],
    ouvertureDebut: '08:00', ouvertureFin: '18:00', capaciteMax: 8,
  },
];

const zones: ZoneAcces[] = definitionsZones.map((z, i) => ({
  ...z,
  lecteurId: `LEC-${String(i + 1).padStart(3, '0')}`,
}));

/* ------------------------------------------------------------------ */
/* Employés et cartes                                                   */
/* ------------------------------------------------------------------ */

const repartitionServices: Service[] = [
  'Production', 'Production', 'Production', 'Production', 'Production', 'Production',
  'Maintenance', 'Maintenance', 'Maintenance',
  'Qualité', 'Qualité', 'Qualité',
  'Logistique', 'Logistique', 'Logistique',
  'Informatique', 'Informatique',
  'Sécurité', 'Sécurité',
  'Ressources humaines', 'Ressources humaines',
  'Direction',
];

const HORAIRES: Array<[string, string]> = [
  ['06:00', '14:00'],
  ['08:00', '17:00'],
  ['08:30', '17:30'],
  ['09:00', '18:00'],
  ['14:00', '22:00'],
];

function niveauPourService(service: Service): NiveauSecurite {
  if (service === 'Direction' || service === 'Sécurité') return 4;
  if (service === 'Informatique' || service === 'Maintenance') return 4;
  if (service === 'Qualité') return 3;
  return 2;
}

const employes: Employe[] = [];
const cartes: Carte[] = [];
const maintenant = new Date();

repartitionServices.forEach((service, index) => {
  const feminin = alea() > 0.55;
  const prenom = piocher(feminin ? PRENOMS_F : PRENOMS_H);
  const nom = piocher(NOMS);
  const id = `E${String(index + 1).padStart(3, '0')}`;
  const [horaireDebut, horaireFin] = piocher(HORAIRES);

  // Deux administrateurs sécurité et quatre superviseurs pour couvrir les
  // trois acteurs du diagramme de cas d'utilisation.
  const role =
    index === 17 || index === 21
      ? 'ADMIN_SECURITE'
      : index === 0 || index === 6 || index === 9 || index === 12
        ? 'SUPERVISEUR'
        : 'EMPLOYE';

  const embauche = new Date(maintenant);
  embauche.setFullYear(embauche.getFullYear() - entier(1, 12));
  embauche.setMonth(entier(0, 11));

  employes.push({
    id,
    matricule: `SF-${String(1000 + index + 1)}`,
    nom,
    prenom,
    poste: piocher(POSTES[service]),
    service,
    email: `${prenom.toLowerCase()}.${nom.toLowerCase().replace(/[^a-z]/g, '')}@smartfactory.sn`,
    telephone: `+221 77 ${entier(100, 999)} ${entier(10, 99)} ${entier(10, 99)}`,
    role,
    statut: index === 19 ? 'SUSPENDU' : 'ACTIF',
    dateEmbauche: embauche.toISOString(),
    horaireDebut,
    horaireFin,
  });

  const emission = new Date(maintenant);
  // La carte n° 11 est émise récemment mais porte un compteur
  // d'authentification très élevé : c'est le cas de clonage planté pour
  // la démonstration (voir règle anti-clonage du moteur IA).
  emission.setMonth(emission.getMonth() - (index === 10 ? 2 : entier(2, 30)));
  const expiration = new Date(emission);
  expiration.setFullYear(expiration.getFullYear() + 3);

  // Quelques cartes non nominales pour alimenter les écrans de gestion.
  const statut =
    index === 19 ? 'SUSPENDUE' : index === 20 ? 'PERDUE' : index === 14 ? 'REVOQUEE' : 'ACTIVE';

  const uid = `04${entier(0, 255).toString(16).padStart(2, '0')}${entier(0, 255)
    .toString(16)
    .padStart(2, '0')}${entier(0, 255).toString(16).padStart(2, '0')}`.toUpperCase();

  cartes.push({
    id: `C${String(index + 1).padStart(3, '0')}`,
    uid,
    employeId: id,
    statut,
    solde: entier(500, 45000),
    plafondJournalier: piocher([10000, 15000, 20000, 25000]),
    dateEmission: emission.toISOString(),
    dateExpiration: expiration.toISOString(),
    niveauHabilitation: niveauPourService(service),
    // La carte E011 porte un compteur incohérent : elle déclenchera la
    // règle anti-clonage du moteur IA lors de son prochain badgeage.
    compteurAuth: index === 10 ? 1240 : entier(40, 400),
    empreinteCle: Array.from({ length: 8 }, () =>
      entier(0, 255).toString(16).padStart(2, '0'),
    )
      .join('')
      .toUpperCase(),
  });
});

/* ------------------------------------------------------------------ */
/* Historique : accès, présences, transactions, alertes                 */
/* ------------------------------------------------------------------ */

const JOURS_HISTORIQUE = 30;

const accesJournal: AccesJournal[] = [];
const transactions: Transaction[] = [];
const presences: Presence[] = [];
const alertes: AlerteIA[] = [];

/** Historique glissant par carte, du plus récent au plus ancien. */
const historiqueCarte = new Map<string, AccesJournal[]>();
const historiqueTransactions = new Map<string, Transaction[]>();

let compteurAcces = 0;
let compteurTransaction = 0;
let compteurAlerte = 0;

function enregistrerAcces(
  carte: Carte,
  employe: Employe,
  zone: ZoneAcces,
  date: Date,
  sens: 'ENTREE' | 'SORTIE',
): AccesJournal {
  const historique = historiqueCarte.get(carte.uid) ?? [];

  const analyse = analyserBadgeage({
    employe,
    carte,
    zone,
    horodatage: date,
    historique,
    zones,
  });

  const droits = evaluerDroitsAcces(carte, employe, zone, date);
  const decision = appliquerVerdictIA(droits, analyse.score);

  compteurAcces += 1;
  const entree: AccesJournal = {
    id: `A${String(compteurAcces).padStart(6, '0')}`,
    carteUid: carte.uid,
    employeId: employe.id,
    zoneId: zone.id,
    horodatage: date.toISOString(),
    resultat: decision.autorise ? 'AUTORISE' : 'REFUSE',
    motifRefus: decision.motif,
    sens,
    scoreIA: analyse.score,
    lecteurId: zone.lecteurId,
  };

  accesJournal.push(entree);
  historiqueCarte.set(carte.uid, [entree, ...historique].slice(0, 20));

  // Une anomalie confirmée par le moteur donne lieu à une alerte tracée.
  if (analyse.anomalie && analyse.typeAlerte) {
    compteurAlerte += 1;
    const ageJours = (maintenant.getTime() - date.getTime()) / 86_400_000;
    const statut =
      ageJours < 1 ? 'NOUVELLE' : ageJours < 3 ? 'EN_COURS' : alea() > 0.25 ? 'RESOLUE' : 'FAUX_POSITIF';
    const traitant = statut === 'NOUVELLE' ? null : 'Fatou Ndiaye';

    alertes.push({
      id: `AL${String(compteurAlerte).padStart(4, '0')}`,
      type: analyse.typeAlerte,
      gravite: graviteDepuisScore(analyse.score),
      statut,
      employeId: employe.id,
      carteUid: carte.uid,
      zoneId: zone.id,
      horodatage: date.toISOString(),
      score: analyse.score,
      facteurs: analyse.facteurs,
      message: `Badgeage anormal de ${employe.prenom} ${employe.nom} en ${zone.nom}`,
      evenementId: entree.id,
      traitePar: traitant,
      commentaire:
        statut === 'RESOLUE'
          ? 'Vérification effectuée auprès du chef de service : intervention planifiée non déclarée.'
          : statut === 'FAUX_POSITIF'
            ? 'Astreinte programmée, comportement légitime. Profil horaire à mettre à jour.'
            : statut === 'EN_COURS'
              ? 'Analyse en cours, employé contacté.'
              : null,
      dateTraitement:
        statut === 'NOUVELLE'
          ? null
          : new Date(date.getTime() + entier(20, 300) * 60_000).toISOString(),
    });
  }

  return entree;
}

function enregistrerTransaction(
  carte: Carte,
  employe: Employe,
  date: Date,
  pointVente: PointVente,
  montant: number,
  libelle: string,
): void {
  const historique = historiqueTransactions.get(carte.uid) ?? [];

  // Même enchaînement que pour un badgeage : contrôle monétique d'abord,
  // analyse comportementale ensuite, verdict enfin. Les scores et les
  // alertes de l'historique sortent donc du moteur réel, pas d'un tirage.
  const debutJour = new Date(date);
  debutJour.setHours(0, 0, 0, 0);
  const cumulJournalier = historique
    .filter(
      (t) =>
        t.type === 'PAIEMENT' &&
        t.statut === 'VALIDEE' &&
        new Date(t.horodatage) >= debutJour,
    )
    .reduce((somme, t) => somme + t.montant, 0);

  const controle = evaluerPaiement(carte, montant, cumulJournalier, date);
  const analyse = controle.autorise
    ? analyserTransaction({
        employe,
        carte,
        montant,
        pointVente,
        horodatage: date,
        historique,
      })
    : { score: 0, facteurs: [], anomalie: false, typeAlerte: null };
  const decision = appliquerVerdictIATransaction(controle, analyse.score);

  const validee = decision.autorise;
  if (validee) carte.solde -= montant;

  compteurTransaction += 1;
  const transaction: Transaction = {
    id: `T${String(compteurTransaction).padStart(6, '0')}`,
    reference: `TRX${date.getFullYear()}${String(compteurTransaction).padStart(6, '0')}`,
    carteUid: carte.uid,
    employeId: employe.id,
    type: 'PAIEMENT',
    montant,
    soldeApres: carte.solde,
    pointVente,
    terminalId: `TPE-${String(entier(1, 6)).padStart(3, '0')}`,
    horodatage: date.toISOString(),
    statut: validee ? 'VALIDEE' : 'REFUSEE',
    motifRefus: decision.motif,
    libelle,
    scoreIA: analyse.score,
  };

  transactions.push(transaction);
  historiqueTransactions.set(carte.uid, [transaction, ...historique].slice(0, 30));

  if (analyse.anomalie) {
    compteurAlerte += 1;
    const ageJours = (maintenant.getTime() - date.getTime()) / 86_400_000;
    const statut =
      ageJours < 1 ? 'NOUVELLE' : ageJours < 3 ? 'EN_COURS' : alea() > 0.3 ? 'RESOLUE' : 'FAUX_POSITIF';

    alertes.push({
      id: `AL${String(compteurAlerte).padStart(4, '0')}`,
      type: 'TRANSACTION_SUSPECTE',
      gravite: graviteDepuisScore(analyse.score),
      statut,
      employeId: employe.id,
      carteUid: carte.uid,
      zoneId: null,
      horodatage: date.toISOString(),
      score: analyse.score,
      facteurs: analyse.facteurs,
      message: `Paiement suspect de ${montant} F CFA par ${employe.prenom} ${employe.nom}`,
      evenementId: transaction.id,
      traitePar: statut === 'NOUVELLE' ? null : 'Fatou Ndiaye',
      commentaire:
        statut === 'RESOLUE'
          ? 'Achat groupé pour l’équipe confirmé par le chef de service.'
          : statut === 'FAUX_POSITIF'
            ? 'Dépense exceptionnelle mais légitime, profil de dépense à réviser.'
            : statut === 'EN_COURS'
              ? 'Vérification du ticket de caisse en cours.'
              : null,
      dateTraitement:
        statut === 'NOUVELLE'
          ? null
          : new Date(date.getTime() + entier(30, 400) * 60_000).toISOString(),
    });
  }
}

const REPAS = [
  ['Menu du jour', 1500],
  ['Thieboudienne', 2000],
  ['Yassa poulet', 1800],
  ['Sandwich + boisson', 1200],
  ['Plat végétarien', 1400],
] as const;

const SNACKS = [
  ['Café', 300],
  ['Boisson fraîche', 500],
  ['Biscuits', 400],
  ['Eau minérale', 250],
] as const;

const zoneAccueil = zones[0];
const zoneCantine = zones[1];

// Parcours d'une journée type, jour par jour, du plus ancien au plus récent.
for (let recul = JOURS_HISTORIQUE; recul >= 0; recul -= 1) {
  const jour = new Date(maintenant);
  jour.setDate(jour.getDate() - recul);
  const estWeekend = jour.getDay() === 0 || jour.getDay() === 6;

  for (const employe of employes) {
    const carte = cartes.find((c) => c.employeId === employe.id);
    if (!carte) continue;
    if (employe.statut !== 'ACTIF' || carte.statut !== 'ACTIVE') continue;

    // Absences, congés et week-ends : la plupart des employés ne viennent pas.
    const present = estWeekend ? alea() < 0.12 : alea() < 0.9;
    if (!present) {
      if (!estWeekend) {
        presences.push({
          id: `P${employe.id}-${cleJour(jour)}`,
          employeId: employe.id,
          date: cleJour(jour),
          heureEntree: null,
          heureSortie: null,
          dureeMinutes: null,
          statut: 'ABSENT',
          retardMinutes: 0,
        });
      }
      continue;
    }

    const debutTheorique = heureEnMinutes(employe.horaireDebut);
    const finTheorique = heureEnMinutes(employe.horaireFin);
    const retard = alea() < 0.18 ? entier(6, 40) : entier(-18, 5);

    const arrivee = new Date(jour);
    arrivee.setHours(0, debutTheorique + retard, entier(0, 59), 0);

    const entreeAccueil = enregistrerAcces(carte, employe, zoneAccueil, arrivee, 'ENTREE');

    // Accès aux zones de travail cohérentes avec le service de l'employé.
    const zonesTravail = zones.filter(
      (z) =>
        z.niveauSecurite > 1 &&
        z.servicesAutorises.includes(employe.service) &&
        carte.niveauHabilitation >= z.niveauSecurite,
    );
    const nbPassages = entier(1, 4);
    for (let p = 0; p < nbPassages && zonesTravail.length > 0; p += 1) {
      const zone = piocher(zonesTravail);
      const passage = new Date(arrivee);
      passage.setMinutes(passage.getMinutes() + entier(10, 380));
      if (passage.getTime() <= maintenant.getTime()) {
        enregistrerAcces(carte, employe, zone, passage, 'ENTREE');
      }
    }

    // Pause déjeuner : badgeage cantine puis paiement du repas.
    if (alea() < 0.78) {
      const dejeuner = new Date(jour);
      dejeuner.setHours(12, entier(0, 55), 0, 0);
      if (dejeuner.getTime() <= maintenant.getTime() && dejeuner > arrivee) {
        enregistrerAcces(carte, employe, zoneCantine, dejeuner, 'ENTREE');
        const [libelle, prix] = piocher(REPAS);
        const paiement = new Date(dejeuner);
        paiement.setMinutes(paiement.getMinutes() + entier(4, 20));
        enregistrerTransaction(carte, employe, paiement, 'CANTINE', prix, libelle);
      }
    }

    // Achat ponctuel au distributeur.
    if (alea() < 0.4) {
      const pause = new Date(arrivee);
      pause.setMinutes(pause.getMinutes() + entier(90, 300));
      if (pause.getTime() <= maintenant.getTime()) {
        const [libelle, prix] = piocher(SNACKS);
        enregistrerTransaction(carte, employe, pause, 'DISTRIBUTEUR', prix, libelle);
      }
    }

    // Recharge du porte-monnaie quand le solde devient faible.
    if (carte.solde < 3000 && alea() < 0.6) {
      const recharge = new Date(arrivee);
      recharge.setMinutes(recharge.getMinutes() + entier(60, 400));
      if (recharge.getTime() <= maintenant.getTime()) {
        const montant = piocher([5000, 10000, 15000, 20000]);
        carte.solde += montant;
        compteurTransaction += 1;
        transactions.push({
          id: `T${String(compteurTransaction).padStart(6, '0')}`,
          reference: `TRX${recharge.getFullYear()}${String(compteurTransaction).padStart(6, '0')}`,
          carteUid: carte.uid,
          employeId: employe.id,
          type: 'RECHARGE',
          montant,
          soldeApres: carte.solde,
          pointVente: 'GUICHET',
          terminalId: 'GUI-001',
          horodatage: recharge.toISOString(),
          statut: 'VALIDEE',
          motifRefus: null,
          libelle: 'Rechargement du porte-monnaie',
          scoreIA: 0,
        });
      }
    }

    // Sortie de fin de poste.
    const sortie = new Date(jour);
    sortie.setHours(0, finTheorique + entier(-15, 65), entier(0, 59), 0);
    const sortieEffectuee = sortie.getTime() <= maintenant.getTime();
    if (sortieEffectuee) {
      enregistrerAcces(carte, employe, zoneAccueil, sortie, 'SORTIE');
    }

    const duree = sortieEffectuee
      ? Math.round((sortie.getTime() - arrivee.getTime()) / 60000)
      : null;

    presences.push({
      id: `P${employe.id}-${cleJour(jour)}`,
      employeId: employe.id,
      date: cleJour(jour),
      heureEntree: entreeAccueil.horodatage,
      heureSortie: sortieEffectuee ? sortie.toISOString() : null,
      dureeMinutes: duree,
      statut: sortieEffectuee ? 'TERMINE' : retard > 5 ? 'RETARD' : 'PRESENT',
      retardMinutes: Math.max(0, retard),
    });
  }

  /* -- Injection de scénarios suspects -------------------------------- */

  // Badgeage nocturne en zone sensible : le scénario exact du diagramme
  // de séquence du document de conception. Forcé sur les deux derniers
  // jours pour que la file d'alertes de l'administrateur ne soit jamais
  // vide à l'ouverture de la console.
  if (recul <= 1 || alea() < 0.3) {
    const employe = piocher(employes.filter((e) => e.statut === 'ACTIF'));
    const carte = cartes.find((c) => c.employeId === employe.id);
    const zonesSensibles = zones.filter(
      (z) => z.niveauSecurite >= 3 && z.servicesAutorises.includes(employe.service),
    );
    if (carte && carte.statut === 'ACTIVE' && zonesSensibles.length > 0) {
      const nuit = new Date(jour);
      nuit.setHours(entier(1, 4), entier(0, 59), 0, 0);
      if (nuit.getTime() <= maintenant.getTime()) {
        enregistrerAcces(carte, employe, piocher(zonesSensibles), nuit, 'ENTREE');
      }
    }
  }

  // Rafale de badgeages : tentative de forçage ou carte relayée.
  if (alea() < 0.18) {
    const employe = piocher(employes.filter((e) => e.statut === 'ACTIF'));
    const carte = cartes.find((c) => c.employeId === employe.id);
    if (carte && carte.statut === 'ACTIVE') {
      const depart = new Date(jour);
      depart.setHours(entier(9, 16), entier(0, 40), 0, 0);
      for (let i = 0; i < 8; i += 1) {
        const instant = new Date(depart.getTime() + i * entier(2, 6) * 60_000);
        if (instant.getTime() <= maintenant.getTime()) {
          enregistrerAcces(carte, employe, piocher(zones), instant, 'ENTREE');
        }
      }
    }
  }

  // Rafale d'achats en soirée : quatre articles chers enchaînés après la
  // fin de poste du porteur. Les montants restent volontairement sous le
  // plafond journalier, sinon le contrôle monétique refuserait la
  // transaction avant même que le moteur IA soit interrogé — et c'est
  // bien la détection comportementale que ce scénario doit exercer.
  if (alea() < 0.22) {
    const eligibles = employes.filter((e) => {
      if (e.statut !== 'ACTIF') return false;
      const c = cartes.find((x) => x.employeId === e.id);
      if (!c || c.statut !== 'ACTIVE' || c.plafondJournalier < 20000) return false;
      const historique = historiqueTransactions.get(c.uid) ?? [];
      // Il faut un panier moyen établi pour que l'écart soit mesurable.
      return historique.filter((t) => t.type === 'PAIEMENT').length >= 3;
    });

    if (eligibles.length > 0) {
      const employe = piocher(eligibles);
      const carte = cartes.find((c) => c.employeId === employe.id)!;
      const finPoste = heureEnMinutes(employe.horaireFin);
      const depart = new Date(jour);
      depart.setHours(0, finPoste + 150, entier(0, 20), 0);

      if (depart.getTime() <= maintenant.getTime()) {
        carte.solde += 25000; // Provision : le refus doit venir de l'IA.
        for (let i = 0; i < 4; i += 1) {
          const instant = new Date(depart.getTime() + i * entier(1, 3) * 60_000);
          enregistrerTransaction(
            carte,
            employe,
            instant,
            'BOUTIQUE',
            4500,
            piocher(['Équipement de protection', 'Lot de consommables', 'Article boutique']),
          );
        }
      }
    }
  }

  // Déplacement impossible : deux bâtiments distants en moins d'une minute.
  if (alea() < 0.14) {
    const employe = piocher(employes.filter((e) => e.statut === 'ACTIF'));
    const carte = cartes.find((c) => c.employeId === employe.id);
    if (carte && carte.statut === 'ACTIVE') {
      const t0 = new Date(jour);
      t0.setHours(entier(9, 17), entier(0, 50), 0, 0);
      const zoneA = zones.find((z) => z.batiment === 'Bâtiment B');
      const zoneB = zones.find((z) => z.batiment === 'Bâtiment D');
      if (zoneA && zoneB && t0.getTime() <= maintenant.getTime()) {
        enregistrerAcces(carte, employe, zoneA, t0, 'ENTREE');
        enregistrerAcces(carte, employe, zoneB, new Date(t0.getTime() + 45_000), 'ENTREE');
      }
    }
  }
}

accesJournal.sort((a, b) => b.horodatage.localeCompare(a.horodatage));
transactions.sort((a, b) => b.horodatage.localeCompare(a.horodatage));
alertes.sort((a, b) => b.horodatage.localeCompare(a.horodatage));

/* ------------------------------------------------------------------ */
/* Journal d'audit chaîné                                               */
/* ------------------------------------------------------------------ */

const adminSecurite = employes.find((e) => e.role === 'ADMIN_SECURITE')!;
const superviseur = employes.find((e) => e.role === 'SUPERVISEUR')!;

const journalAudit: JournalAudit[] = [];
let hmacPrecedent = ANCRE_CHAINE;

function ajouterAudit(
  horodatage: string,
  acteur: Employe,
  action: JournalAudit['action'],
  cible: string,
  details: string,
): void {
  const sequence = journalAudit.length + 1;
  const base: Omit<JournalAudit, 'hmac'> = {
    id: `J${String(sequence).padStart(6, '0')}`,
    sequence,
    horodatage,
    acteurId: acteur.id,
    acteurNom: `${acteur.prenom} ${acteur.nom}`,
    acteurRole: acteur.role,
    action,
    cible,
    details,
    adresseIp: `10.20.${entier(1, 8)}.${entier(2, 250)}`,
    hmacPrecedent,
  };
  const hmac = scellerEntree(base);
  journalAudit.push({ ...base, hmac });
  hmacPrecedent = hmac;
}

// Événements sensibles tracés : émissions de carte, refus d'accès,
// traitements d'alerte et connexions — pas les badgeages nominaux.
const evenementsAudit: Array<{
  horodatage: string;
  acteur: Employe;
  action: JournalAudit['action'];
  cible: string;
  details: string;
}> = [];

for (const carte of cartes.slice(0, 8)) {
  const employe = employes.find((e) => e.id === carte.employeId)!;
  evenementsAudit.push({
    horodatage: carte.dateEmission,
    acteur: adminSecurite,
    action: 'EMISSION_CARTE',
    cible: `Carte ${carte.uid}`,
    details: `Émission de la carte pour ${employe.prenom} ${employe.nom} (habilitation niveau ${carte.niveauHabilitation})`,
  });
}

for (const acces of accesJournal.filter((a) => a.resultat === 'REFUSE').slice(0, 45)) {
  const employe = employes.find((e) => e.id === acces.employeId);
  const zone = zones.find((z) => z.id === acces.zoneId);
  evenementsAudit.push({
    horodatage: acces.horodatage,
    acteur: adminSecurite,
    action: 'BADGEAGE',
    cible: `${zone?.nom ?? acces.zoneId} — carte ${acces.carteUid}`,
    details: `Accès refusé (${acces.motifRefus}) pour ${employe ? `${employe.prenom} ${employe.nom}` : 'porteur inconnu'} — score IA ${acces.scoreIA}/100`,
  });
}

for (const alerte of alertes.filter((a) => a.dateTraitement).slice(0, 30)) {
  evenementsAudit.push({
    horodatage: alerte.dateTraitement!,
    acteur: adminSecurite,
    action: 'TRAITEMENT_ALERTE',
    cible: `Alerte ${alerte.id}`,
    details: `Alerte ${alerte.type} classée « ${alerte.statut} »`,
  });
}

for (const carte of cartes.filter((c) => c.statut !== 'ACTIVE')) {
  const employe = employes.find((e) => e.id === carte.employeId)!;
  const quand = new Date(maintenant);
  quand.setDate(quand.getDate() - entier(2, 25));
  evenementsAudit.push({
    horodatage: quand.toISOString(),
    acteur: adminSecurite,
    action: carte.statut === 'REVOQUEE' ? 'REVOCATION_CARTE' : 'SUSPENSION_CARTE',
    cible: `Carte ${carte.uid}`,
    details: `Carte de ${employe.prenom} ${employe.nom} passée au statut ${carte.statut}`,
  });
}

for (let i = 0; i < 12; i += 1) {
  const quand = new Date(maintenant);
  quand.setDate(quand.getDate() - i);
  quand.setHours(entier(7, 9), entier(0, 59), 0, 0);
  evenementsAudit.push({
    horodatage: quand.toISOString(),
    acteur: i % 2 === 0 ? adminSecurite : superviseur,
    action: 'CONNEXION',
    cible: 'Console de supervision',
    details: 'Authentification réussie sur la console',
  });
}

const rotation = new Date(maintenant);
rotation.setDate(rotation.getDate() - 14);
evenementsAudit.push({
  horodatage: rotation.toISOString(),
  acteur: adminSecurite,
  action: 'ROTATION_CLE',
  cible: 'PKI — autorité de certification interne',
  details: 'Rotation trimestrielle de la clé de scellement du journal d’audit',
});

evenementsAudit
  .sort((a, b) => a.horodatage.localeCompare(b.horodatage))
  .forEach((e) => ajouterAudit(e.horodatage, e.acteur, e.action, e.cible, e.details));

/* ------------------------------------------------------------------ */
/* Export                                                               */
/* ------------------------------------------------------------------ */

export interface DonneesInitiales {
  employes: Employe[];
  cartes: Carte[];
  zones: ZoneAcces[];
  accesJournal: AccesJournal[];
  transactions: Transaction[];
  presences: Presence[];
  alertes: AlerteIA[];
  journalAudit: JournalAudit[];
}

export const donneesInitiales: DonneesInitiales = {
  employes,
  cartes,
  zones,
  accesJournal,
  transactions,
  presences,
  alertes,
  journalAudit,
};
