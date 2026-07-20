/**
 * Agrégations dérivées de l'état.
 *
 * Fonctions pures : elles prennent les collections en entrée et n'ont
 * aucune dépendance au store, ce qui les rend testables isolément et
 * réutilisables par les graphiques comme par les cartes de synthèse.
 */

import type {
  AccesJournal,
  AlerteIA,
  Carte,
  Employe,
  Presence,
  Transaction,
  TypeAlerte,
  ZoneAcces,
} from '@/types';
import { TYPES_ALERTE } from '@/types';
import { cleJour } from '@/lib/format';

const JOUR_MS = 86_400_000;

/* ------------------------------------------------------------------ */
/* Indicateurs du jour                                                  */
/* ------------------------------------------------------------------ */

export interface IndicateursJour {
  presentsMaintenant: number;
  effectifActif: number;
  accesJour: number;
  refusJour: number;
  tauxRefus: number;
  alertesNouvelles: number;
  alertesCritiques: number;
  transactionsJour: number;
  montantJour: number;
  cartesActives: number;
  cartesBloquees: number;
  retardsJour: number;
}

export function indicateursDuJour(
  employes: Employe[],
  cartes: Carte[],
  acces: AccesJournal[],
  transactions: Transaction[],
  presences: Presence[],
  alertes: AlerteIA[],
): IndicateursJour {
  const aujourdhui = cleJour(new Date());

  const presencesJour = presences.filter((p) => p.date === aujourdhui);
  const accesJour = acces.filter((a) => cleJour(a.horodatage) === aujourdhui);
  const refusJour = accesJour.filter((a) => a.resultat === 'REFUSE');
  const transactionsJour = transactions.filter(
    (t) => cleJour(t.horodatage) === aujourdhui && t.statut === 'VALIDEE',
  );

  return {
    presentsMaintenant: presencesJour.filter(
      (p) => p.statut === 'PRESENT' || p.statut === 'RETARD',
    ).length,
    effectifActif: employes.filter((e) => e.statut === 'ACTIF').length,
    accesJour: accesJour.length,
    refusJour: refusJour.length,
    tauxRefus: accesJour.length ? (refusJour.length / accesJour.length) * 100 : 0,
    alertesNouvelles: alertes.filter((a) => a.statut === 'NOUVELLE').length,
    alertesCritiques: alertes.filter(
      (a) => a.gravite === 'CRITIQUE' && a.statut !== 'RESOLUE' && a.statut !== 'FAUX_POSITIF',
    ).length,
    transactionsJour: transactionsJour.filter((t) => t.type === 'PAIEMENT').length,
    montantJour: transactionsJour
      .filter((t) => t.type === 'PAIEMENT')
      .reduce((somme, t) => somme + t.montant, 0),
    cartesActives: cartes.filter((c) => c.statut === 'ACTIVE').length,
    cartesBloquees: cartes.filter((c) => c.statut !== 'ACTIVE').length,
    retardsJour: presencesJour.filter((p) => p.retardMinutes > 0).length,
  };
}

/* ------------------------------------------------------------------ */
/* Séries temporelles                                                   */
/* ------------------------------------------------------------------ */

export interface PointAcces {
  jour: string;
  libelle: string;
  autorises: number;
  refuses: number;
}

/** Accès autorisés / refusés par jour sur la période demandée. */
export function tendanceAcces(acces: AccesJournal[], jours = 14): PointAcces[] {
  const serie: PointAcces[] = [];
  const maintenant = Date.now();

  for (let i = jours - 1; i >= 0; i -= 1) {
    const date = new Date(maintenant - i * JOUR_MS);
    const cle = cleJour(date);
    const duJour = acces.filter((a) => cleJour(a.horodatage) === cle);
    serie.push({
      jour: cle,
      libelle: date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
      autorises: duJour.filter((a) => a.resultat === 'AUTORISE').length,
      refuses: duJour.filter((a) => a.resultat === 'REFUSE').length,
    });
  }
  return serie;
}

export interface PointHoraire {
  heure: string;
  passages: number;
}

/** Répartition des badgeages par heure sur les dernières 24 h. */
export function repartitionHoraire(acces: AccesJournal[]): PointHoraire[] {
  const compteurs = new Array<number>(24).fill(0);
  const limite = Date.now() - JOUR_MS;

  for (const a of acces) {
    const date = new Date(a.horodatage);
    if (date.getTime() >= limite) compteurs[date.getHours()] += 1;
  }

  return compteurs.map((passages, heure) => ({
    heure: `${String(heure).padStart(2, '0')}h`,
    passages,
  }));
}

export interface PointMonetique {
  jour: string;
  libelle: string;
  montant: number;
  operations: number;
}

/** Chiffre d'affaires interne par jour. */
export function tendanceMonetique(
  transactions: Transaction[],
  jours = 14,
): PointMonetique[] {
  const serie: PointMonetique[] = [];
  const maintenant = Date.now();

  for (let i = jours - 1; i >= 0; i -= 1) {
    const date = new Date(maintenant - i * JOUR_MS);
    const cle = cleJour(date);
    const duJour = transactions.filter(
      (t) => cleJour(t.horodatage) === cle && t.type === 'PAIEMENT' && t.statut === 'VALIDEE',
    );
    serie.push({
      jour: cle,
      libelle: date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }),
      montant: duJour.reduce((somme, t) => somme + t.montant, 0),
      operations: duJour.length,
    });
  }
  return serie;
}

/* ------------------------------------------------------------------ */
/* Répartitions                                                         */
/* ------------------------------------------------------------------ */

export interface PartAlerte {
  type: TypeAlerte;
  libelle: string;
  valeur: number;
}

export function alertesParType(alertes: AlerteIA[]): PartAlerte[] {
  const compteurs = new Map<TypeAlerte, number>();
  for (const a of alertes) compteurs.set(a.type, (compteurs.get(a.type) ?? 0) + 1);

  return [...compteurs.entries()]
    .map(([type, valeur]) => ({ type, libelle: TYPES_ALERTE[type].libelle, valeur }))
    .sort((a, b) => b.valeur - a.valeur);
}

export interface OccupationZone {
  zone: ZoneAcces;
  passages24h: number;
  refus24h: number;
  /** Personnes distinctes ayant badgé dans les 24 dernières heures. */
  personnes: number;
}

export function occupationZones(
  zones: ZoneAcces[],
  acces: AccesJournal[],
): OccupationZone[] {
  const limite = Date.now() - JOUR_MS;
  const recents = acces.filter((a) => new Date(a.horodatage).getTime() >= limite);

  return zones
    .map((zone) => {
      const duZone = recents.filter((a) => a.zoneId === zone.id);
      return {
        zone,
        passages24h: duZone.length,
        refus24h: duZone.filter((a) => a.resultat === 'REFUSE').length,
        personnes: new Set(duZone.map((a) => a.employeId).filter(Boolean)).size,
      };
    })
    .sort((a, b) => b.passages24h - a.passages24h);
}

export interface DepenseEmploye {
  employe: Employe;
  total: number;
  operations: number;
}

export function topDepenses(
  employes: Employe[],
  transactions: Transaction[],
  limite = 5,
): DepenseEmploye[] {
  const totaux = new Map<string, { total: number; operations: number }>();

  for (const t of transactions) {
    if (t.type !== 'PAIEMENT' || t.statut !== 'VALIDEE') continue;
    const courant = totaux.get(t.employeId) ?? { total: 0, operations: 0 };
    totaux.set(t.employeId, {
      total: courant.total + t.montant,
      operations: courant.operations + 1,
    });
  }

  return [...totaux.entries()]
    .map(([employeId, agregat]) => ({
      employe: employes.find((e) => e.id === employeId)!,
      ...agregat,
    }))
    .filter((d) => d.employe)
    .sort((a, b) => b.total - a.total)
    .slice(0, limite);
}

/* ------------------------------------------------------------------ */
/* Synthèse individuelle                                                */
/* ------------------------------------------------------------------ */

export interface SyntheseEmploye {
  presencesMois: number;
  heuresMois: number;
  retardsMois: number;
  depensesMois: number;
  accesRefuses: number;
  alertesOuvertes: number;
}

export function syntheseEmploye(
  employeId: string,
  presences: Presence[],
  transactions: Transaction[],
  acces: AccesJournal[],
  alertes: AlerteIA[],
): SyntheseEmploye {
  const limite = Date.now() - 30 * JOUR_MS;
  const dansLaPeriode = (iso: string) => new Date(iso).getTime() >= limite;

  const sesPresences = presences.filter(
    (p) => p.employeId === employeId && new Date(p.date).getTime() >= limite,
  );

  return {
    presencesMois: sesPresences.filter((p) => p.statut !== 'ABSENT').length,
    heuresMois:
      Math.round(
        (sesPresences.reduce((somme, p) => somme + (p.dureeMinutes ?? 0), 0) / 60) * 10,
      ) / 10,
    retardsMois: sesPresences.filter((p) => p.retardMinutes > 0).length,
    depensesMois: transactions
      .filter(
        (t) =>
          t.employeId === employeId &&
          t.type === 'PAIEMENT' &&
          t.statut === 'VALIDEE' &&
          dansLaPeriode(t.horodatage),
      )
      .reduce((somme, t) => somme + t.montant, 0),
    accesRefuses: acces.filter(
      (a) =>
        a.employeId === employeId && a.resultat === 'REFUSE' && dansLaPeriode(a.horodatage),
    ).length,
    alertesOuvertes: alertes.filter(
      (a) =>
        a.employeId === employeId && (a.statut === 'NOUVELLE' || a.statut === 'EN_COURS'),
    ).length,
  };
}
