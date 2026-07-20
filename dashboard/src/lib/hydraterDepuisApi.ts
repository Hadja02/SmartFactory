/**
 * Peuple le store avec les données réelles de l'API après un login
 * authentique — remplace `chargerDonneesDemo` pour ce cas.
 *
 * Chaque route encadrement (employes, cartes, vues globales, alertes,
 * audit) est appelée indépendamment : un compte EMPLOYE reçoit un 403
 * sur la plupart d'entre elles (RBAC backend), ce qui ne doit pas
 * empêcher le reste de charger. `/zones` reste ouverte à tout compte.
 */

import { acces, alertes, audit, cartes, employes, presence, transactions, zones } from '@/lib/api/endpoints';
import {
  versAlerte,
  versEmploye,
  versEntreeAudit,
  versMotifRefus,
  versNiveauSecurite,
  versPresenceGlobale,
  versStatutCarte,
  versTransactionGlobale,
} from '@/lib/api/adapters';
import { useStore } from '@/store/useStore';
import type { AccesJournal, Carte, ZoneAcces } from '@/types';

const SENTINEL_EMISSION_INCONNUE = new Date(0).toISOString();
const SENTINEL_PERMANENTE = new Date('2999-01-01T00:00:00.000Z').toISOString();

async function silencieux<T>(promesse: Promise<T[]>): Promise<T[]> {
  try {
    return await promesse;
  } catch {
    return []; // 403 (rôle insuffisant) ou route indisponible : pas une erreur bloquante ici
  }
}

export async function hydraterDepuisApi(): Promise<void> {
  const [dtoEmployes, dtoCartes, dtoZones, dtoAcces, dtoTransactions, dtoPresences, dtoAlertes, dtoAudit] =
    await Promise.all([
      silencieux(employes.lister()),
      silencieux(cartes.lister()),
      silencieux(zones.lister()),
      silencieux(acces.journal()),
      silencieux(transactions.listerToutes()),
      silencieux(presence.listerToutes()),
      silencieux(alertes.lister()),
      silencieux(audit.lister()),
    ]);

  const zonesAdaptees: ZoneAcces[] = dtoZones.map((z) => ({
    id: String(z.id_zone),
    // Le backend n'a pas de code court séparé du nom — dérivé ici, pas
    // une valeur stockée en base.
    code: z.nom_zone.slice(0, 3).toUpperCase(),
    nom: z.nom_zone,
    niveauSecurite: versNiveauSecurite(z.niveau_securite),
    batiment: '—', // le backend ne rattache pas de bâtiment à une zone
    servicesAutorises: [],
    ouvertureDebut: '00:00',
    ouvertureFin: '23:59',
    capaciteMax: 0,
    lecteurId: '—',
  }));

  const cartesAdaptees: Carte[] = dtoCartes.map((c) => ({
    id: String(c.id_carte),
    uid: c.uid,
    employeId: String(c.id_employe),
    statut: versStatutCarte(c.statut),
    solde: Number(c.solde),
    plafondJournalier: 0, // pas de notion de plafond journalier côté backend
    // '—' faisait planter formaterDate() (RangeError: Invalid time value) sur
    // toute vraie carte — /cartes n'expose pas date_emission, et une carte
    // permanente (date_expiration NULL en base, cas réel) n'a pas d'échéance.
    // Dates sentinelles plutôt qu'un texte non parsable : le calcul "carte
    // expirée ?" reste correct (jamais, pour la sentinelle permanente).
    dateEmission: SENTINEL_EMISSION_INCONNUE,
    dateExpiration: c.date_expiration ?? SENTINEL_PERMANENTE,
    // Mismatch de modèle, pas juste une valeur manquante : le backend
    // n'a pas de "niveau" unique par carte, il track des droits par zone
    // (table droitacces). 1 (le plus bas) est un choix arbitraire tant
    // qu'aucune page n'agrège les droits réels de la carte en un niveau.
    niveauHabilitation: 1,
    compteurAuth: 0, // non exposé par l'API
    empreinteCle: '—', // la clé diversifiée ne quitte jamais le HSM/SAM côté serveur
  }));

  const accesAdapte: AccesJournal[] = dtoAcces.map((a) => ({
    id: String(a.id_acces),
    employeId: null, // la route ne renvoie que le matricule, pas d'id employé exploitable ici
    carteUid: a.uid_carte,
    zoneId: String(a.id_zone),
    sens: a.sens === 'entree' ? 'ENTREE' : 'SORTIE',
    resultat: a.resultat === 'autorise' ? 'AUTORISE' : 'REFUSE',
    motifRefus: versMotifRefus(a.motif_refus),
    horodatage: a.horodatage,
    lecteurId: a.terminal_id,
    scoreIA: 0, // le scoring en temps réel n'est pas encore branché côté backend
  }));

  useStore.getState().chargerDonneesReelles({
    employes: dtoEmployes.map(versEmploye),
    cartes: cartesAdaptees,
    zones: zonesAdaptees,
    accesJournal: accesAdapte,
    transactions: dtoTransactions.map(versTransactionGlobale),
    presences: dtoPresences.map(versPresenceGlobale),
    alertes: dtoAlertes.map(versAlerte),
    journalAudit: dtoAudit.map(versEntreeAudit),
  });
}
