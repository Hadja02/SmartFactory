/**
 * Journal d'audit intègre.
 *
 * Chaque entrée scelle par HMAC-SHA256 son propre contenu **et** le HMAC
 * de l'entrée précédente. La piste forme donc une chaîne : altérer ou
 * supprimer une entrée invalide toutes les suivantes, ce qui rend la
 * falsification détectable et fonde la non-répudiation exigée par le
 * document de conception.
 */

import type { JournalAudit, VerificationIntegrite } from '@/types';
import { CLE_AUDIT_DEMO, hmacSha256 } from './crypto';

/** Ancre de la chaîne : le HMAC « précédent » de la toute première entrée. */
export const ANCRE_CHAINE = '0'.repeat(64);

/**
 * Sérialise les champs scellés d'une entrée.
 * Tout champ absent d'ici pourrait être modifié sans casser le sceau :
 * la liste doit couvrir l'intégralité du contenu signifiant.
 */
export function chargeUtileAudit(entree: Omit<JournalAudit, 'hmac'>): string {
  return [
    entree.sequence,
    entree.horodatage,
    entree.acteurId,
    entree.acteurNom,
    entree.acteurRole,
    entree.action,
    entree.cible,
    entree.details,
    entree.adresseIp,
    entree.hmacPrecedent,
  ].join('|');
}

/** Calcule le sceau d'une entrée. */
export function scellerEntree(entree: Omit<JournalAudit, 'hmac'>): string {
  return hmacSha256(CLE_AUDIT_DEMO, chargeUtileAudit(entree));
}

/**
 * Recalcule la chaîne complète et signale la première entrée corrompue.
 *
 * Deux conditions doivent tenir pour chaque entrée :
 *  1. son `hmacPrecedent` correspond bien au HMAC de l'entrée qui la précède ;
 *  2. son propre HMAC correspond au recalcul de sa charge utile.
 */
export function verifierChaine(entrees: JournalAudit[]): VerificationIntegrite {
  const triees = [...entrees].sort((a, b) => a.sequence - b.sequence);
  let precedent = ANCRE_CHAINE;

  for (let i = 0; i < triees.length; i += 1) {
    const entree = triees[i];
    const { hmac, ...base } = entree;

    if (base.hmacPrecedent !== precedent) {
      return {
        valide: false,
        entreesVerifiees: i,
        premiereEntreeInvalide: entree.sequence,
        message: `Rupture de chaînage à l'entrée n° ${entree.sequence} : le HMAC précédent référencé ne correspond pas. Une entrée a été supprimée ou réordonnée.`,
      };
    }

    if (scellerEntree(base) !== hmac) {
      return {
        valide: false,
        entreesVerifiees: i,
        premiereEntreeInvalide: entree.sequence,
        message: `Sceau invalide à l'entrée n° ${entree.sequence} : le contenu a été modifié après enregistrement.`,
      };
    }

    precedent = hmac;
  }

  return {
    valide: true,
    entreesVerifiees: triees.length,
    premiereEntreeInvalide: null,
    message: `Chaîne intègre : les ${triees.length} entrées ont été recalculées et vérifiées de bout en bout.`,
  };
}
