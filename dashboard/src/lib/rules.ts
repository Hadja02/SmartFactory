/**
 * Règles de contrôle d'accès et de monétique.
 *
 * L'ordre d'évaluation reproduit celui du diagramme de séquence : le
 * backend vérifie d'abord les droits statiques attachés à la carte, puis
 * seulement ensuite interroge le moteur IA. Une carte révoquée est donc
 * refusée sans consommer d'analyse comportementale.
 */

import type {
  Carte,
  Employe,
  MotifRefus,
  MotifRefusTransaction,
  ZoneAcces,
} from '@/types';
import { heureEnMinutes, minutesDepuisMinuit } from './format';
import { SEUIL_ANOMALIE } from './ai';

export interface DecisionAcces {
  autorise: boolean;
  motif: MotifRefus | null;
}

/** Vérifie les droits statiques d'une carte sur une zone, hors analyse IA. */
export function evaluerDroitsAcces(
  carte: Carte | null,
  employe: Employe | null,
  zone: ZoneAcces,
  horodatage: Date,
): DecisionAcces {
  if (!carte || !employe) {
    return { autorise: false, motif: 'CARTE_INCONNUE' };
  }

  const expiree = new Date(carte.dateExpiration).getTime() < horodatage.getTime();
  if (carte.statut !== 'ACTIVE' || expiree || employe.statut !== 'ACTIF') {
    return { autorise: false, motif: 'CARTE_INACTIVE' };
  }

  if (carte.niveauHabilitation < zone.niveauSecurite) {
    return { autorise: false, motif: 'HABILITATION_INSUFFISANTE' };
  }

  // Le niveau 1 est ouvert à tout le personnel ; au-delà, le service doit
  // figurer dans la liste des services autorisés de la zone.
  if (
    zone.niveauSecurite > 1 &&
    !zone.servicesAutorises.includes(employe.service)
  ) {
    return { autorise: false, motif: 'SERVICE_NON_AUTORISE' };
  }

  const minutes = minutesDepuisMinuit(horodatage);
  const ouverture = heureEnMinutes(zone.ouvertureDebut);
  const fermeture = heureEnMinutes(zone.ouvertureFin);
  if (minutes < ouverture || minutes > fermeture) {
    return { autorise: false, motif: 'HORS_HORAIRE_ZONE' };
  }

  return { autorise: true, motif: null };
}

/** Applique le verdict du moteur IA à une décision d'accès déjà validée. */
export function appliquerVerdictIA(
  decision: DecisionAcces,
  score: number,
): DecisionAcces {
  if (!decision.autorise) return decision;
  if (score >= SEUIL_ANOMALIE) {
    return { autorise: false, motif: 'ANOMALIE_IA' };
  }
  return decision;
}

export interface DecisionTransaction {
  autorise: boolean;
  motif: MotifRefusTransaction | null;
}

/** Vérifie qu'un paiement peut être débité de la carte. */
export function evaluerPaiement(
  carte: Carte,
  montant: number,
  cumulJournalier: number,
  horodatage: Date,
): DecisionTransaction {
  const expiree = new Date(carte.dateExpiration).getTime() < horodatage.getTime();
  if (carte.statut !== 'ACTIVE' || expiree) {
    return { autorise: false, motif: 'CARTE_INACTIVE' };
  }
  if (montant > carte.solde) {
    return { autorise: false, motif: 'SOLDE_INSUFFISANT' };
  }
  if (cumulJournalier + montant > carte.plafondJournalier) {
    return { autorise: false, motif: 'PLAFOND_DEPASSE' };
  }
  return { autorise: true, motif: null };
}

/** Applique le verdict du moteur IA à un paiement déjà validé. */
export function appliquerVerdictIATransaction(
  decision: DecisionTransaction,
  score: number,
): DecisionTransaction {
  if (!decision.autorise) return decision;
  if (score >= SEUIL_ANOMALIE) {
    return { autorise: false, motif: 'ANOMALIE_IA' };
  }
  return decision;
}

/**
 * Matrice des droits : indique si un service donné peut accéder à une zone.
 * Alimente l'écran de gestion des zones.
 */
export function serviceAutorise(zone: ZoneAcces, service: string): boolean {
  return zone.niveauSecurite === 1 || zone.servicesAutorises.includes(service as never);
}
