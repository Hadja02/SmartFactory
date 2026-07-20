/**
 * Session applicative côté API.
 *
 * Séparé du store métier (`useStore`) à dessein : celui-ci détient les
 * données de la maquette, celui-là le lien avec le serveur — jeton,
 * identité, disponibilité, réglages du simulateur de terminal. Les deux
 * cohabitent, parce que l'API ne couvre qu'une partie des écrans.
 */

import { create } from 'zustand';
import { auth, definirJeton, sante, surJetonRejete, versRole } from '@/lib/api';
import type { ChargeJeton, RoleApi } from '@/lib/api';
import type { Role } from '@/types';

/* ------------------------------------------------------------------ */
/* Décodage du jeton                                                    */
/* ------------------------------------------------------------------ */

/**
 * Lit la charge utile d'un JWT sans en vérifier la signature.
 *
 * Vérifier ici n'aurait aucun sens : la clé est au serveur, et c'est lui
 * qui tranche à chaque requête. Le décodage ne sert qu'à afficher le
 * bon rôle et à savoir quand la session expire.
 */
function lireChargeJeton(jeton: string): ChargeJeton | null {
  try {
    const charge = jeton.split('.')[1];
    if (!charge) return null;
    const json = atob(charge.replace(/-/g, '+').replace(/_/g, '/'));
    const decode = JSON.parse(json) as Partial<ChargeJeton>;
    if (typeof decode.sub !== 'string' || typeof decode.exp !== 'number') return null;
    return { sub: decode.sub, role: (decode.role ?? 'employe') as RoleApi, exp: decode.exp };
  } catch {
    return null;
  }
}

function jetonExpire(charge: ChargeJeton): boolean {
  return charge.exp * 1000 <= Date.now();
}

/* ------------------------------------------------------------------ */
/* Persistance                                                          */
/* ------------------------------------------------------------------ */

const CLE_JETON = 'smart-factory.jeton';
const CLE_MATRICULE = 'smart-factory.matricule';
const CLE_NOM = 'smart-factory.nom';
const CLE_PRENOM = 'smart-factory.prenom';
const CLE_TERMINAL = 'smart-factory.terminal';

/*
 * `sessionStorage` plutôt que `localStorage` : le jeton disparaît à la
 * fermeture de l'onglet. Un jeton porteur reste lisible par tout script
 * de la page ; réduire sa durée de vie au navigateur est le minimum tant
 * qu'il n'est pas déplacé dans un cookie `HttpOnly`.
 */
function lireStockage(cle: string): string | null {
  try {
    return sessionStorage.getItem(cle);
  } catch {
    return null;
  }
}

function ecrireStockage(cle: string, valeur: string | null): void {
  try {
    if (valeur === null) sessionStorage.removeItem(cle);
    else sessionStorage.setItem(cle, valeur);
  } catch {
    // Navigation privée ou stockage saturé : la session vit en mémoire.
  }
}

/* ------------------------------------------------------------------ */
/* Réglages du simulateur de terminal                                   */
/* ------------------------------------------------------------------ */

/**
 * Ce qu'un vrai lecteur détient en propre : son identité déclarée au
 * serveur, sa clé d'API, et la clé maître de son module de sécurité.
 */
export interface ConfigTerminal {
  terminalId: string;
  cleApi: string;
  /** Clé maître anti-clonage, en hexadécimal (32 octets). */
  cleMaitre: string;
}

const CONFIG_TERMINAL_DEFAUT: ConfigTerminal = {
  terminalId: 'RFID-ATELIER-01',
  cleApi: '',
  cleMaitre: '',
};

function lireConfigTerminal(): ConfigTerminal {
  const brut = lireStockage(CLE_TERMINAL);
  if (!brut) return CONFIG_TERMINAL_DEFAUT;
  try {
    return { ...CONFIG_TERMINAL_DEFAUT, ...(JSON.parse(brut) as Partial<ConfigTerminal>) };
  } catch {
    return CONFIG_TERMINAL_DEFAUT;
  }
}

/* ------------------------------------------------------------------ */
/* Store                                                                */
/* ------------------------------------------------------------------ */

export type EtatSante = 'inconnue' | 'verification' | 'disponible' | 'indisponible';

export interface UtilisateurApi {
  idEmploye: number;
  matricule: string;
  /** Absents tant que `GET /auth/me` n'a pas répondu (cf. connecter). */
  nom: string;
  prenom: string;
  role: Role;
  /** Expiration du jeton, en millisecondes epoch. */
  expireLe: number;
}

interface EtatApi {
  jeton: string | null;
  utilisateur: UtilisateurApi | null;
  sante: EtatSante;
  configTerminal: ConfigTerminal;

  /** Vrai quand les écrans doivent lire le serveur plutôt que la maquette. */
  connecte: () => boolean;

  connecter: (matricule: string, motDePasse: string) => Promise<UtilisateurApi>;
  deconnecter: () => void;
  verifierSante: () => Promise<void>;
  majConfigTerminal: (patch: Partial<ConfigTerminal>) => void;
}

/** Restaure la session d'un rechargement de page, si le jeton court toujours. */
function sessionInitiale(): { jeton: string | null; utilisateur: UtilisateurApi | null } {
  const jeton = lireStockage(CLE_JETON);
  if (!jeton) return { jeton: null, utilisateur: null };

  const charge = lireChargeJeton(jeton);
  if (!charge || jetonExpire(charge)) {
    ecrireStockage(CLE_JETON, null);
    return { jeton: null, utilisateur: null };
  }

  definirJeton(jeton);
  return {
    jeton,
    utilisateur: {
      idEmploye: Number(charge.sub),
      matricule: lireStockage(CLE_MATRICULE) ?? `Employé n° ${charge.sub}`,
      nom: lireStockage(CLE_NOM) ?? '',
      prenom: lireStockage(CLE_PRENOM) ?? '',
      role: versRole(charge.role),
      expireLe: charge.exp * 1000,
    },
  };
}

export const useApi = create<EtatApi>((set, get) => {
  const initiale = sessionInitiale();

  return {
    jeton: initiale.jeton,
    utilisateur: initiale.utilisateur,
    sante: 'inconnue',
    configTerminal: lireConfigTerminal(),

    connecte: () => get().jeton !== null,

    connecter: async (matricule, motDePasse) => {
      const { access_token } = await auth.connexion(matricule, motDePasse);

      const charge = lireChargeJeton(access_token);
      if (!charge) throw new Error('Jeton illisible renvoyé par l’API');

      const utilisateur: UtilisateurApi = {
        idEmploye: Number(charge.sub),
        matricule,
        nom: '',
        prenom: '',
        role: versRole(charge.role),
        expireLe: charge.exp * 1000,
      };

      definirJeton(access_token);
      ecrireStockage(CLE_JETON, access_token);
      ecrireStockage(CLE_MATRICULE, matricule);
      set({ jeton: access_token, utilisateur, sante: 'disponible' });

      // Le JWT ne porte que l'id et le rôle : le nom/prénom affichés
      // (carte virtuelle, en-tête) viennent d'un aller séparé, non
      // bloquant pour la connexion elle-même.
      auth
        .moi()
        .then(({ nom, prenom }) => {
          ecrireStockage(CLE_NOM, nom);
          ecrireStockage(CLE_PRENOM, prenom);
          const courant = get().utilisateur;
          if (courant) set({ utilisateur: { ...courant, nom, prenom } });
        })
        .catch(() => {
          // Best-effort : l'identité complète reste vide, le reste de la
          // session (jeton, rôle) fonctionne normalement sans elle.
        });

      return utilisateur;
    },

    deconnecter: () => {
      definirJeton(null);
      ecrireStockage(CLE_JETON, null);
      ecrireStockage(CLE_NOM, null);
      ecrireStockage(CLE_PRENOM, null);
      set({ jeton: null, utilisateur: null });
    },

    verifierSante: async () => {
      set({ sante: 'verification' });
      try {
        await sante();
        set({ sante: 'disponible' });
      } catch {
        set({ sante: 'indisponible' });
      }
    },

    majConfigTerminal: (patch) => {
      const configTerminal = { ...get().configTerminal, ...patch };
      ecrireStockage(CLE_TERMINAL, JSON.stringify(configTerminal));
      set({ configTerminal });
    },
  };
});

/*
 * Un 401 signifie que le serveur a rejeté le jeton — expiré, ou compte
 * désactivé entre-temps. Le purger tout de suite évite que chaque écran
 * rejoue la même requête vouée à échouer.
 */
surJetonRejete(() => useApi.getState().deconnecter());
