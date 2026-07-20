/**
 * Défi-réponse anti-clonage — la moitié « carte » du protocole.
 *
 * Transposition fidèle de `backend/securite/anti_clonage.py` : ce module
 * calcule ce qu'une puce MIFARE DESFire répondrait au lecteur. Il permet
 * au simulateur de terminal de dialoguer avec la vraie API plutôt que de
 * rejouer une maquette.
 *
 *   clé diversifiée = HMAC(clé maître, UID)
 *   réponse         = HMAC(clé diversifiée, défi)
 *
 * Un clone qui a copié l'UID mais ignore la clé maître dérive une
 * mauvaise clé diversifiée, donc échoue au défi : c'est précisément ce
 * que démontre le bouton « cloner » de l'écran Terminal.
 *
 * La clé maître ne devrait jamais résider dans un navigateur — sur une
 * installation réelle elle vit dans le module de sécurité du lecteur.
 * Elle n'est saisissable ici que parce que cet écran *joue le rôle de la
 * carte* : c'est le même compromis, assumé, que `carte/simulateur.py`.
 */

import { depuisHexa, encoder, hmacSha256Octets, versHexa } from './crypto';

/** Clé propre à une carte, dérivée de la clé maître et de l'UID. */
export function deriverCleCarte(cleMaitre: Uint8Array, uid: string): Uint8Array {
  return hmacSha256Octets(cleMaitre, encoder(uid));
}

/**
 * Réponse au défi, en hexadécimal, prête pour le champ `reponse_defi`
 * de `POST /acces`.
 *
 * @param cleMaitreHexa Clé maître en hexadécimal (32 octets), telle que
 *   `ANTI_CLONAGE_CLE_MAITRE_HEX` côté serveur.
 * @param uid UID de la carte présentée au lecteur.
 * @param defiHexa Défi renvoyé par `GET /acces/defi`.
 */
export function repondreAuDefi(cleMaitreHexa: string, uid: string, defiHexa: string): string {
  const cleCarte = deriverCleCarte(depuisHexa(cleMaitreHexa), uid);
  return versHexa(hmacSha256Octets(cleCarte, depuisHexa(defiHexa)));
}

/**
 * Réponse d'une carte clonée : l'UID est authentique, la clé maître ne
 * l'est pas. Sert à démontrer le rejet — l'API doit répondre 401.
 */
export function repondreAuDefiEnClone(uid: string, defiHexa: string): string {
  const cleMaitreUsurpee = crypto.getRandomValues(new Uint8Array(32));
  const cleCarte = deriverCleCarte(cleMaitreUsurpee, uid);
  return versHexa(hmacSha256Octets(cleCarte, depuisHexa(defiHexa)));
}

/** Vérifie qu'une clé maître saisie a la forme attendue : 32 octets en hexadécimal. */
export function cleMaitreValide(cleMaitreHexa: string): boolean {
  return /^[0-9a-fA-F]{64}$/.test(cleMaitreHexa.trim());
}
