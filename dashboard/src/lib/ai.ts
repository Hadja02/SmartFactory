/**
 * Moteur de détection d'anomalies.
 *
 * Système de score explicable : chaque règle qui se déclenche ajoute un
 * poids au score total et une phrase au tableau `facteurs`. L'administrateur
 * sécurité voit donc *pourquoi* une alerte a été levée, et non un simple
 * verdict opaque — exigence directe du scénario « badgeage suspect » du
 * document de conception.
 *
 * Dans le système cible, ce module est remplacé par un modèle entraîné
 * (détection d'outliers sur les historiques de badgeage et de dépense).
 * La forme du contrat — score 0-100 + facteurs — reste identique, ce qui
 * permet de brancher le modèle sans toucher à l'interface.
 */

import type {
  AccesJournal,
  Carte,
  Employe,
  PointVente,
  Transaction,
  TypeAlerte,
  ZoneAcces,
} from '@/types';
import { heureEnMinutes, minutesDepuisMinuit } from './format';

/** Au-delà de ce score, l'événement est considéré comme anormal. */
export const SEUIL_ANOMALIE = 70;

/** Score à partir duquel on affiche un avertissement sans bloquer. */
export const SEUIL_VIGILANCE = 40;

export interface ResultatIA {
  score: number;
  facteurs: string[];
  anomalie: boolean;
  typeAlerte: TypeAlerte | null;
}

export interface ContexteBadgeage {
  employe: Employe | null;
  carte: Carte | null;
  zone: ZoneAcces;
  horodatage: Date;
  /** Accès récents de la même carte, du plus récent au plus ancien. */
  historique: AccesJournal[];
  /** Toutes les zones, pour évaluer la plausibilité d'un déplacement. */
  zones: ZoneAcces[];
}

export interface ContexteTransaction {
  employe: Employe;
  carte: Carte;
  montant: number;
  pointVente: PointVente;
  horodatage: Date;
  /** Transactions récentes de la même carte, du plus récent au plus ancien. */
  historique: Transaction[];
}

const MINUTE = 60_000;

function borner(valeur: number): number {
  return Math.max(0, Math.min(100, Math.round(valeur)));
}

/**
 * Analyse un badgeage et renvoie un score d'anomalie explicable.
 *
 * Le type d'alerte retourné correspond à la règle au poids le plus fort
 * parmi celles qui se sont déclenchées.
 */
export function analyserBadgeage(ctx: ContexteBadgeage): ResultatIA {
  const { employe, carte, zone, horodatage, historique, zones } = ctx;
  const facteurs: string[] = [];
  const candidats: Array<{ poids: number; type: TypeAlerte }> = [];
  let score = 0;

  const minutes = minutesDepuisMinuit(horodatage);
  const jour = horodatage.getDay();

  // --- Règle 1 : hors de la plage horaire habituelle de l'employé --------
  if (employe) {
    const debut = heureEnMinutes(employe.horaireDebut);
    const fin = heureEnMinutes(employe.horaireFin);
    const tolerance = 60;
    if (minutes < debut - tolerance || minutes > fin + tolerance) {
      const poids = 38;
      score += poids;
      candidats.push({ poids, type: 'BADGEAGE_HORS_HORAIRE' });
      facteurs.push(
        `Badgeage à ${formatHeure(horodatage)}, hors de la plage habituelle ${employe.horaireDebut}–${employe.horaireFin} (±1 h)`,
      );
    }
  }

  // --- Règle 2 : plage nocturne ------------------------------------------
  if (minutes < 5 * 60 || minutes >= 23 * 60) {
    const poids = 22;
    score += poids;
    candidats.push({ poids, type: 'BADGEAGE_HORS_HORAIRE' });
    facteurs.push('Accès en plage nocturne (23 h – 5 h)');
  }

  // --- Règle 3 : week-end -------------------------------------------------
  if (jour === 0 || jour === 6) {
    score += 12;
    facteurs.push(
      `Accès un ${jour === 0 ? 'dimanche' : 'samedi'}, jour non ouvré pour ce profil`,
    );
  }

  // --- Règle 4 : fréquence de badgeage anormale --------------------------
  const dernièreHeure = historique.filter(
    (a) => horodatage.getTime() - new Date(a.horodatage).getTime() < 60 * MINUTE,
  );
  if (dernièreHeure.length >= 6) {
    // Poids progressif : plus la rafale est dense, plus elle pèse.
    const poids = 26 + Math.min(20, (dernièreHeure.length - 6) * 5);
    score += poids;
    candidats.push({ poids, type: 'FREQUENCE_ANORMALE' });
    facteurs.push(
      `${dernièreHeure.length} badgeages sur la dernière heure (usage courant : 1 à 3)`,
    );
  }

  // --- Règle 5 : déplacement physiquement impossible ---------------------
  const precedent = historique.find((a) => a.zoneId !== zone.id);
  if (precedent) {
    const ecartMinutes =
      (horodatage.getTime() - new Date(precedent.horodatage).getTime()) / MINUTE;
    const zonePrecedente = zones.find((z) => z.id === precedent.zoneId);
    if (ecartMinutes >= 0 && ecartMinutes < 2 && zonePrecedente) {
      const memeBatiment = zonePrecedente.batiment === zone.batiment;
      if (!memeBatiment) {
        const poids = 45;
        score += poids;
        candidats.push({ poids, type: 'DEPLACEMENT_IMPOSSIBLE' });
        facteurs.push(
          `Badgeage précédent en ${zonePrecedente.nom} (${zonePrecedente.batiment}) il y a ${ecartMinutes.toFixed(1)} min : trajet impossible`,
        );
      }
    }
  }

  // --- Règle 6 : refus consécutifs ---------------------------------------
  // On ne compte que les refus motivés par les droits (porte forcée,
  // habilitation absente…). Compter les refus déjà prononcés par l'IA
  // rendrait la règle circulaire : un premier refus en entraînerait un
  // second, qui renforcerait le score, et la carte resterait bloquée
  // indéfiniment. La fenêtre est en outre limitée à 30 minutes.
  let refusConsecutifs = 0;
  for (const acces of historique.slice(0, 10)) {
    const recent =
      horodatage.getTime() - new Date(acces.horodatage).getTime() < 30 * MINUTE;
    if (!recent) break;
    if (acces.resultat === 'REFUSE' && acces.motifRefus !== 'ANOMALIE_IA') {
      refusConsecutifs += 1;
    } else break;
  }
  if (refusConsecutifs >= 3) {
    // Une carte qui essuie refus sur refus à des portes auxquelles elle
    // n'a pas droit est la signature d'une carte perdue ou volée que l'on
    // « promène » : le poids croît avec le nombre de tentatives.
    const poids = 30 + Math.min(20, (refusConsecutifs - 3) * 7);
    score += poids;
    candidats.push({ poids, type: 'TENTATIVES_REPETEES' });
    facteurs.push(
      `${refusConsecutifs} refus consécutifs sur cette carte en moins de 30 minutes`,
    );
  }

  // --- Règle 7 : zone critique hors horaire d'ouverture ------------------
  const ouverture = heureEnMinutes(zone.ouvertureDebut);
  const fermeture = heureEnMinutes(zone.ouvertureFin);
  if (zone.niveauSecurite >= 3 && (minutes < ouverture || minutes > fermeture)) {
    const poids = 18;
    score += poids;
    candidats.push({ poids, type: 'BADGEAGE_HORS_HORAIRE' });
    facteurs.push(
      `Zone de niveau ${zone.niveauSecurite} sollicitée hors de ses horaires (${zone.ouvertureDebut}–${zone.ouvertureFin})`,
    );
  }

  // --- Règle 8 : incohérence du compteur anti-clonage --------------------
  // Le compteur d'authentification de la puce s'incrémente à chaque
  // présentation. On le confronte au maximum physiquement atteignable
  // depuis l'émission de la carte (8 présentations par jour, ce qui est
  // déjà large). Un compteur au-delà de ce plafond signale une puce
  // dupliquée dont les deux exemplaires incrémentent le même compteur.
  if (carte && carte.compteurAuth > 0) {
    const joursDepuisEmission = Math.max(
      1,
      (horodatage.getTime() - new Date(carte.dateEmission).getTime()) / 86_400_000,
    );
    const plafondPlausible = Math.max(60, Math.round(joursDepuisEmission * 8));
    if (carte.compteurAuth > plafondPlausible) {
      const poids = 48;
      score += poids;
      candidats.push({ poids, type: 'CLONAGE_SUSPECTE' });
      facteurs.push(
        `Compteur d'authentification à ${carte.compteurAuth} alors que la carte, émise il y a ${Math.round(joursDepuisEmission)} jours, ne peut dépasser ~${plafondPlausible} présentations : duplication probable`,
      );
    }
  }

  // --- Règle 9 : profil d'usage inhabituel pour la zone ------------------
  if (employe && zone.niveauSecurite >= 3) {
    const dejaVenu = historique.some((a) => a.zoneId === zone.id);
    if (!dejaVenu && historique.length >= 5) {
      const poids = 20;
      score += poids;
      candidats.push({ poids, type: 'USURPATION_SUSPECTEE' });
      facteurs.push(
        `Première présentation en ${zone.nom} alors que l'historique de la carte est fourni`,
      );
    }
  }

  const total = borner(score);
  const dominante = candidats.sort((a, b) => b.poids - a.poids)[0] ?? null;

  return {
    score: total,
    facteurs,
    anomalie: total >= SEUIL_ANOMALIE,
    typeAlerte: total >= SEUIL_ANOMALIE && dominante ? dominante.type : null,
  };
}

/** Analyse une demande de paiement et renvoie un score d'anomalie. */
export function analyserTransaction(ctx: ContexteTransaction): ResultatIA {
  const { employe, carte, montant, horodatage, historique } = ctx;
  const facteurs: string[] = [];
  let score = 0;

  const paiements = historique.filter((t) => t.type === 'PAIEMENT');

  // --- Règle 1 : montant très supérieur au panier habituel ---------------
  // La référence exclut la dernière heure. Sans cette précaution, une
  // série de paiements frauduleux rapprochés relèverait elle-même la
  // moyenne et masquerait l'anomalie qu'elle constitue : le signal
  // « montant inhabituel » s'éteindrait au moment précis où le signal
  // « cadence anormale » s'allume.
  const reference = paiements.filter(
    (t) => horodatage.getTime() - new Date(t.horodatage).getTime() >= 60 * MINUTE,
  );
  if (reference.length >= 3) {
    const moyenne =
      reference.reduce((somme, t) => somme + t.montant, 0) / reference.length;
    if (moyenne > 0 && montant > moyenne * 3) {
      score += 32;
      facteurs.push(
        `Montant ${Math.round(montant / moyenne)} fois supérieur au panier habituel de l'employé (${Math.round(moyenne)} F CFA hors période récente)`,
      );
    }
  }

  // --- Règle 2 : cadence de paiement anormale ----------------------------
  const dernières10min = paiements.filter(
    (t) => horodatage.getTime() - new Date(t.horodatage).getTime() < 10 * MINUTE,
  );
  if (dernières10min.length >= 3) {
    score += 28;
    facteurs.push(
      `${dernières10min.length + 1} paiements en moins de 10 minutes sur la même carte`,
    );
  }

  // --- Règle 3 : dépense hors horaire de travail -------------------------
  const minutes = minutesDepuisMinuit(horodatage);
  const debut = heureEnMinutes(employe.horaireDebut);
  const fin = heureEnMinutes(employe.horaireFin);
  if (minutes < debut - 60 || minutes > fin + 120) {
    score += 22;
    facteurs.push(
      `Paiement à ${formatHeure(horodatage)}, hors de la plage d'activité de l'employé`,
    );
  }

  // --- Règle 4 : consommation proche du plafond journalier ---------------
  const debutJour = new Date(horodatage);
  debutJour.setHours(0, 0, 0, 0);
  const cumulJour = paiements
    .filter((t) => new Date(t.horodatage) >= debutJour && t.statut === 'VALIDEE')
    .reduce((somme, t) => somme + t.montant, 0);
  if (cumulJour + montant > carte.plafondJournalier * 0.9) {
    score += 16;
    facteurs.push(
      `Cumul du jour porté à ${cumulJour + montant} F CFA, soit plus de 90 % du plafond (${carte.plafondJournalier} F CFA)`,
    );
  }

  const total = borner(score);
  return {
    score: total,
    facteurs,
    anomalie: total >= SEUIL_ANOMALIE,
    typeAlerte: total >= SEUIL_ANOMALIE ? 'TRANSACTION_SUSPECTE' : null,
  };
}

/** Gravité déduite du score, pour hiérarchiser la file d'alertes. */
export function graviteDepuisScore(score: number) {
  if (score >= 90) return 'CRITIQUE' as const;
  if (score >= 78) return 'ELEVEE' as const;
  if (score >= 70) return 'MOYENNE' as const;
  return 'FAIBLE' as const;
}

function formatHeure(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}
