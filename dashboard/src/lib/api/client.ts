/**
 * Client HTTP de l'API Smart Factory.
 *
 * Une seule porte de sortie vers le réseau : le jeton, la base d'URL et
 * la traduction des erreurs y sont centralisés. Les modules de domaine
 * (`endpoints.ts`) décrivent les routes, jamais le transport.
 *
 * La base d'URL vaut `/api` par défaut et non `http://localhost:8000` :
 * l'API n'expose aucun en-tête CORS, donc un appel direct depuis le
 * navigateur serait bloqué. Le proxy de développement de Vite (cf.
 * `vite.config.ts`) réécrit `/api/*` vers le backend côté serveur, où la
 * politique d'origine ne s'applique pas.
 */

/** Réponse d'erreur de l'API : `{"detail": "..."}` ou la forme validation de FastAPI. */
interface DetailValidation {
  loc: Array<string | number>;
  msg: string;
  type: string;
}

/** Erreur renvoyée par l'API avec un statut HTTP exploitable. */
export class ErreurApi extends Error {
  readonly statut: number;
  readonly corps: unknown;

  constructor(statut: number, message: string, corps?: unknown) {
    super(message);
    this.name = 'ErreurApi';
    this.statut = statut;
    this.corps = corps;
  }

  /** Vrai quand le jeton est absent, invalide ou expiré. */
  get estNonAuthentifie(): boolean {
    return this.statut === 401;
  }

  /** Vrai quand le rôle du compte ne couvre pas l'action demandée. */
  get estInterdit(): boolean {
    return this.statut === 403;
  }

  /** Vrai quand une dépendance du backend n'est pas provisionnée (PKI, clé maître). */
  get estNonConfigure(): boolean {
    return this.statut === 503;
  }

  /** Vrai quand la limitation de débit du serveur a coupé l'appel. */
  get estTropDeRequetes(): boolean {
    return this.statut === 429;
  }
}

/** Erreur de transport : API éteinte, DNS, proxy absent. */
export class ErreurReseau extends Error {
  constructor(message = 'API injoignable') {
    super(message);
    this.name = 'ErreurReseau';
  }
}

const BASE = import.meta.env.VITE_API_URL ?? '/api';

/* ------------------------------------------------------------------ */
/* Jeton                                                                */
/* ------------------------------------------------------------------ */

/*
 * Le jeton est détenu par le store (`store/useApi.ts`), qui le pousse
 * ici. L'inverse — le client important le store — créerait un cycle,
 * puisque le store appelle le client.
 */
let jetonCourant: string | null = null;
let surExpiration: (() => void) | null = null;

export function definirJeton(jeton: string | null): void {
  jetonCourant = jeton;
}

/** Enregistre le rappel déclenché sur un 401 (session périmée). */
export function surJetonRejete(rappel: () => void): void {
  surExpiration = rappel;
}

/* ------------------------------------------------------------------ */
/* Lecture des erreurs                                                  */
/* ------------------------------------------------------------------ */

function estDetailValidation(valeur: unknown): valeur is DetailValidation[] {
  return (
    Array.isArray(valeur) &&
    valeur.every((e) => typeof e === 'object' && e !== null && 'msg' in e && 'loc' in e)
  );
}

/**
 * Extrait un message lisible du corps d'erreur. FastAPI renvoie une
 * chaîne pour les erreurs métier levées par les routeurs, et un tableau
 * structuré pour les échecs de validation Pydantic (422) — les deux
 * doivent finir en une phrase affichable.
 */
function messageDepuisCorps(corps: unknown, statut: number): string {
  if (typeof corps === 'object' && corps !== null && 'detail' in corps) {
    const detail = (corps as { detail: unknown }).detail;

    if (typeof detail === 'string') return detail;

    if (estDetailValidation(detail)) {
      return detail
        .map((e) => {
          const champ = e.loc.filter((p) => p !== 'body' && p !== 'query').join('.');
          return champ ? `${champ} : ${e.msg}` : e.msg;
        })
        .join(' · ');
    }
  }
  return `Erreur HTTP ${statut}`;
}

/* ------------------------------------------------------------------ */
/* Requête                                                              */
/* ------------------------------------------------------------------ */

/** Identifiants d'un terminal, transmis en en-têtes dédiés. */
export interface IdentiteTerminal {
  terminalId: string;
  cleApi: string;
}

interface OptionsRequete {
  methode?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  /** Corps JSON ; sérialisé et typé `application/json` automatiquement. */
  corps?: unknown;
  /** Paramètres de requête ; les valeurs `undefined` sont omises. */
  parametres?: Record<string, string | number | boolean | undefined>;
  /** Envoie le jeton d'authentification. Vrai par défaut dès qu'un jeton existe. */
  authentifie?: boolean;
  /**
   * Authentifie le terminal appelant. Le serveur attend ces valeurs en
   * en-têtes et non dans le corps : un secret glissé dans la charge
   * utile finit dans le moindre journal de requêtes.
   */
  terminal?: IdentiteTerminal;
  signal?: AbortSignal;
}

export async function requete<T>(chemin: string, options: OptionsRequete = {}): Promise<T> {
  const { methode = 'GET', corps, parametres, authentifie = true, terminal, signal } = options;

  const url = new URL(`${BASE}${chemin}`, window.location.origin);
  if (parametres) {
    for (const [cle, valeur] of Object.entries(parametres)) {
      if (valeur !== undefined) url.searchParams.set(cle, String(valeur));
    }
  }

  const entetes: Record<string, string> = { Accept: 'application/json' };
  if (corps !== undefined) entetes['Content-Type'] = 'application/json';
  if (authentifie && jetonCourant) entetes.Authorization = `Bearer ${jetonCourant}`;
  if (terminal) {
    entetes['X-Terminal-Id'] = terminal.terminalId;
    entetes['X-Terminal-Cle'] = terminal.cleApi;
  }

  let reponse: Response;
  try {
    reponse = await fetch(url, {
      method: methode,
      headers: entetes,
      body: corps === undefined ? undefined : JSON.stringify(corps),
      signal,
    });
  } catch (erreur) {
    // `fetch` ne rejette que sur un échec de transport : l'API est
    // éteinte, ou le proxy n'est pas en place. Distinguer ce cas d'un
    // 4xx évite d'afficher « erreur serveur » quand rien n'écoute.
    if (erreur instanceof DOMException && erreur.name === 'AbortError') throw erreur;
    throw new ErreurReseau();
  }

  if (reponse.status === 401 && authentifie && jetonCourant) surExpiration?.();

  const texte = await reponse.text();
  const charge: unknown = texte ? JSON.parse(texte) : null;

  if (!reponse.ok) {
    throw new ErreurApi(reponse.status, messageDepuisCorps(charge, reponse.status), charge);
  }

  return charge as T;
}

/**
 * Message d'erreur affichable, quelle que soit la nature de l'échec.
 * Évite de répéter la même cascade de `instanceof` dans chaque écran.
 */
export function messageErreur(erreur: unknown): string {
  if (erreur instanceof ErreurReseau) {
    return 'API injoignable — vérifiez que le backend tourne sur le port 8000.';
  }
  if (erreur instanceof ErreurApi) return erreur.message;
  if (erreur instanceof Error) return erreur.message;
  return 'Erreur inattendue';
}
