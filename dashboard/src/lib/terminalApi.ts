/**
 * Exécution d'une opération de terminal contre la vraie API.
 *
 * Pendant réel des actions simulées par `useStore` : mêmes entrées,
 * même trace d'exécution en sortie, mais l'opération part sur le réseau
 * et c'est le serveur qui tranche. La trace n'est plus un scénario joué
 * d'avance — elle relate ce qui s'est effectivement passé, refus compris.
 *
 * Les quatre opérations partagent le même préambule : demander un défi,
 * y répondre avec la clé diversifiée de la carte. Le badgeage l'exigeait
 * seul autrefois ; le paiement et le pointage l'exigent désormais aussi,
 * puisqu'une carte clonée ne doit pas davantage payer ni pointer
 * qu'ouvrir une porte.
 */

import { acces, presence, transactions } from '@/lib/api';
import { ErreurApi, messageErreur, type IdentiteTerminal } from '@/lib/api';
import { repondreAuDefi, repondreAuDefiEnClone } from '@/lib/anticlonage';
import type { EtapeTrace } from '@/store/useStore';
import type { ConfigTerminal } from '@/store/useApi';

export interface ResultatApi {
  succes: boolean;
  verdict: string;
  detail: string;
  reference: string;
  horodatage: string;
  etapes: EtapeTrace[];
}

/** Identifiant d'idempotence : un rejeu accidentel est rejeté en 409, pas débité deux fois. */
function referenceIdempotence(prefixe: string): string {
  const alea = crypto.getRandomValues(new Uint32Array(2));
  return `${prefixe}-${alea[0].toString(36)}${alea[1].toString(36)}`.toUpperCase();
}

function identite(config: ConfigTerminal): IdentiteTerminal {
  return { terminalId: config.terminalId, cleApi: config.cleApi };
}

function echec(verdict: string, cause: unknown, etapes: EtapeTrace[]): ResultatApi {
  return {
    succes: false,
    verdict,
    detail: messageErreur(cause),
    reference: '—',
    horodatage: new Date().toISOString(),
    etapes,
  };
}

/* ------------------------------------------------------------------ */
/* Préambule commun : le défi                                           */
/* ------------------------------------------------------------------ */

interface Preuve {
  reponse: string;
  etapes: EtapeTrace[];
}

/**
 * Demande un défi au serveur et calcule la réponse de la carte.
 *
 * `enClone` répond avec une clé maître tirée au hasard, comme le ferait
 * une carte dont on n'a copié que l'UID : le serveur doit refuser.
 */
async function obtenirPreuve(
  uid: string,
  config: ConfigTerminal,
  acteur: EtapeTrace['acteur'],
  enClone: boolean,
): Promise<Preuve> {
  const etapes: EtapeTrace[] = [];

  const { defi } = await acces.defi(uid, identite(config));
  etapes.push({
    acteur: 'Backend',
    libelle: `Défi émis (POST /acces/defi) : ${defi.slice(0, 16)}… — usage unique, 30 s, lié à ce terminal`,
    statut: 'ok',
  });

  const reponse = enClone
    ? repondreAuDefiEnClone(uid, defi)
    : repondreAuDefi(config.cleMaitre, uid, defi);

  etapes.push({
    acteur,
    libelle: enClone
      ? 'Clone : réponse calculée avec une clé maître usurpée — l’UID est copié, pas le secret'
      : 'Carte : réponse HMAC calculée avec la clé diversifiée (jamais transmise)',
    statut: enClone ? 'alerte' : 'ok',
  });

  return { reponse, etapes };
}

/** Vrai quand le refus du serveur est celui qu'on cherchait à démontrer. */
function estRejetAntiClonage(cause: unknown): boolean {
  return cause instanceof ErreurApi && cause.estNonAuthentifie;
}

/* ------------------------------------------------------------------ */
/* Badgeage                                                             */
/* ------------------------------------------------------------------ */

export interface ParametresBadgeage {
  uid: string;
  sens: 'entree' | 'sortie';
  config: ConfigTerminal;
  /** Zone imposée — réservée aux terminaux sans zone fixe en base. */
  idZone?: number;
  enClone?: boolean;
}

export async function badgerViaApi(params: ParametresBadgeage): Promise<ResultatApi> {
  const { uid, sens, config, idZone, enClone = false } = params;

  const etapes: EtapeTrace[] = [
    {
      acteur: 'Lecteur RFID',
      libelle: `Carte ${uid} présentée au lecteur ${config.terminalId}`,
      statut: 'info',
    },
  ];

  let preuve: Preuve;
  try {
    preuve = await obtenirPreuve(uid, config, 'Lecteur RFID', enClone);
    etapes.push(...preuve.etapes);
  } catch (cause) {
    return echec('LECTEUR HORS LIGNE', cause, [
      ...etapes,
      { acteur: 'Backend', libelle: messageErreur(cause), statut: 'refus' },
    ]);
  }

  try {
    const resultat = await acces.badger(
      { uid_carte: uid, sens, reponse_defi: preuve.reponse, id_zone: idZone },
      identite(config),
    );

    const autorise = resultat.resultat === 'autorise';
    etapes.push({
      acteur: 'Backend',
      libelle: 'Défi vérifié, terminal reconnu — zone imposée par l’inscription du lecteur',
      statut: 'ok',
    });
    etapes.push({
      acteur: "Journal d'audit",
      libelle: `Badgeage n° ${resultat.id_acces} enregistré en base`,
      statut: 'ok',
    });
    etapes.push({
      acteur: 'Lecteur RFID',
      libelle: autorise
        ? 'Ouverture du tourniquet — accès accordé'
        : `Accès refusé — ${resultat.motif_refus ?? 'motif non précisé'}`,
      statut: autorise ? 'ok' : 'refus',
    });

    return {
      succes: autorise,
      verdict: autorise ? 'ACCÈS AUTORISÉ' : 'ACCÈS REFUSÉ',
      detail: autorise
        ? `Passage en ${sens === 'entree' ? 'entrée' : 'sortie'} enregistré.`
        : (resultat.motif_refus ?? 'Refusé par les contrôles de la base.'),
      reference: `ACC-${resultat.id_acces}`,
      horodatage: resultat.horodatage,
      etapes,
    };
  } catch (cause) {
    const antiClonage = estRejetAntiClonage(cause);
    etapes.push({
      acteur: 'Backend',
      libelle: antiClonage
        ? 'Réponse au défi invalide — la carte n’a pas prouvé qu’elle détenait la clé'
        : messageErreur(cause),
      statut: 'refus',
    });
    etapes.push({
      acteur: 'Lecteur RFID',
      libelle: 'Accès refusé, message affiché au porteur',
      statut: 'refus',
    });

    return echec(antiClonage ? 'CARTE NON AUTHENTIFIÉE' : 'BADGEAGE REFUSÉ', cause, etapes);
  }
}

/* ------------------------------------------------------------------ */
/* Paiement                                                             */
/* ------------------------------------------------------------------ */

export interface ParametresPaiement {
  uid: string;
  montant: string;
  config: ConfigTerminal;
  enClone?: boolean;
}

export async function payerViaApi(params: ParametresPaiement): Promise<ResultatApi> {
  const { uid, montant, config, enClone = false } = params;
  const reference = referenceIdempotence('TPE');

  const etapes: EtapeTrace[] = [
    {
      acteur: 'Terminal de paiement',
      libelle: `Carte ${uid} présentée — débit de ${montant} F CFA`,
      statut: 'info',
    },
  ];

  let preuve: Preuve;
  try {
    preuve = await obtenirPreuve(uid, config, 'Terminal de paiement', enClone);
    etapes.push(...preuve.etapes);
  } catch (cause) {
    return echec('TERMINAL HORS LIGNE', cause, [
      ...etapes,
      { acteur: 'Backend', libelle: messageErreur(cause), statut: 'refus' },
    ]);
  }

  etapes.push({
    acteur: 'Terminal de paiement',
    libelle: `Référence d’idempotence ${reference} — protège d’un double débit en cas de rejeu`,
    statut: 'info',
  });

  try {
    const resultat = await transactions.payer(
      {
        uid_carte: uid,
        montant,
        reference_idempotence: reference,
        reponse_defi: preuve.reponse,
      },
      identite(config),
    );

    etapes.push({
      acteur: 'Backend',
      libelle: 'Solde, statut de carte et activité du porteur vérifiés par le déclencheur de la base',
      statut: 'ok',
    });
    etapes.push({
      acteur: "Journal d'audit",
      libelle: `Transaction n° ${resultat.id_transaction} enregistrée`,
      statut: 'ok',
    });
    etapes.push({
      acteur: 'Terminal de paiement',
      libelle: `Paiement accepté — nouveau solde ${resultat.solde_apres} F CFA`,
      statut: 'ok',
    });

    return {
      succes: true,
      verdict: 'PAIEMENT ACCEPTÉ',
      detail: `Nouveau solde : ${resultat.solde_apres} F CFA.`,
      reference: `TRX-${resultat.id_transaction}`,
      horodatage: resultat.created_at,
      etapes,
    };
  } catch (cause) {
    const antiClonage = estRejetAntiClonage(cause);
    etapes.push({
      acteur: 'Backend',
      libelle: antiClonage
        ? 'Réponse au défi invalide — la carte n’a pas prouvé qu’elle détenait la clé'
        : messageErreur(cause),
      statut: 'refus',
    });
    etapes.push({
      acteur: 'Terminal de paiement',
      libelle: 'Paiement refusé, message affiché au porteur',
      statut: 'refus',
    });

    return echec(antiClonage ? 'CARTE NON AUTHENTIFIÉE' : 'PAIEMENT REFUSÉ', cause, etapes);
  }
}

/* ------------------------------------------------------------------ */
/* Rechargement                                                         */
/* ------------------------------------------------------------------ */

export interface ParametresRechargement {
  uid: string;
  montant: string;
  type: 'rechargement' | 'remboursement';
  motif: string;
  config: ConfigTerminal;
}

/**
 * Crédit du porte-monnaie. N'exige pas de défi — la carte ne prouve
 * rien ici — mais un compte d'encadrement, dont le jeton part avec la
 * requête. C'est ce qui empêche une clé de terminal, à elle seule, de
 * créditer une carte d'un montant arbitraire.
 */
export async function rechargerViaApi(params: ParametresRechargement): Promise<ResultatApi> {
  const { uid, montant, type, motif, config } = params;
  const reference = referenceIdempotence('GUI');

  const etapes: EtapeTrace[] = [
    {
      acteur: 'Terminal de paiement',
      libelle: `Carte ${uid} présentée — ${type} de ${montant} F CFA`,
      statut: 'info',
    },
    {
      acteur: 'Administrateur sécurité',
      libelle: 'Opération créditrice : le jeton d’un compte d’encadrement accompagne la requête',
      statut: 'info',
    },
  ];

  try {
    const resultat = await transactions.recharger(
      {
        uid_carte: uid,
        type_transaction: type,
        montant,
        reference_idempotence: reference,
        motif,
      },
      identite(config),
    );

    etapes.push({
      acteur: 'Backend',
      libelle: 'Rôle vérifié, terminal reconnu — solde crédité par le déclencheur de la base',
      statut: 'ok',
    });
    etapes.push({
      acteur: "Journal d'audit",
      libelle: `Crédit n° ${resultat.id_transaction} tracé nominativement (action credit_carte)`,
      statut: 'ok',
    });

    return {
      succes: true,
      verdict: 'CRÉDIT ACCEPTÉ',
      detail: `Nouveau solde : ${resultat.solde_apres} F CFA.`,
      reference: `TRX-${resultat.id_transaction}`,
      horodatage: resultat.created_at,
      etapes,
    };
  } catch (cause) {
    const interdit = cause instanceof ErreurApi && cause.estInterdit;
    etapes.push({
      acteur: 'Backend',
      libelle: interdit
        ? 'Rôle insuffisant — créditer une carte suppose un compte superviseur ou administrateur sécurité'
        : messageErreur(cause),
      statut: 'refus',
    });

    return echec('CRÉDIT REFUSÉ', cause, etapes);
  }
}

/* ------------------------------------------------------------------ */
/* Pointage                                                             */
/* ------------------------------------------------------------------ */

export interface ParametresPointage {
  uid: string;
  config: ConfigTerminal;
  enClone?: boolean;
}

export async function pointerViaApi(params: ParametresPointage): Promise<ResultatApi> {
  const { uid, config, enClone = false } = params;

  const etapes: EtapeTrace[] = [
    {
      acteur: 'Lecteur RFID',
      libelle: `Carte ${uid} présentée au lecteur ${config.terminalId} pour pointage`,
      statut: 'info',
    },
  ];

  let preuve: Preuve;
  try {
    preuve = await obtenirPreuve(uid, config, 'Lecteur RFID', enClone);
    etapes.push(...preuve.etapes);
  } catch (cause) {
    return echec('LECTEUR HORS LIGNE', cause, [
      ...etapes,
      { acteur: 'Backend', libelle: messageErreur(cause), statut: 'refus' },
    ]);
  }

  try {
    const resultat = await presence.badger(
      { uid_carte: uid, reponse_defi: preuve.reponse },
      identite(config),
    );

    const ferme = resultat.heure_sortie !== null;
    etapes.push({
      acteur: 'Backend',
      libelle: ferme
        ? 'Journée en cours trouvée — heure de sortie enregistrée'
        : 'Aucune journée ouverte — heure d’entrée enregistrée',
      statut: 'ok',
    });

    return {
      succes: true,
      verdict: ferme ? 'SORTIE ENREGISTRÉE' : 'ENTRÉE ENREGISTRÉE',
      detail: ferme
        ? `Journée close (pointage n° ${resultat.id_presence}).`
        : `Journée ouverte (pointage n° ${resultat.id_presence}).`,
      reference: `PRE-${resultat.id_presence}`,
      horodatage: resultat.heure_sortie ?? resultat.heure_entree,
      etapes,
    };
  } catch (cause) {
    const antiClonage = estRejetAntiClonage(cause);
    etapes.push({
      acteur: 'Backend',
      libelle: antiClonage
        ? 'Réponse au défi invalide — la carte n’a pas prouvé qu’elle détenait la clé'
        : messageErreur(cause),
      statut: 'refus',
    });

    return echec(antiClonage ? 'CARTE NON AUTHENTIFIÉE' : 'POINTAGE REFUSÉ', cause, etapes);
  }
}
