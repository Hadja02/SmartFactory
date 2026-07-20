/**
 * Primitives d'intégrité du journal d'audit — SHA-256 et HMAC-SHA256.
 *
 * Implémentation synchrone et sans dépendance (RFC 6234 pour SHA-256,
 * RFC 2104 pour HMAC), volontairement lisible : elle sert de support
 * pédagogique au chaînage d'audit décrit dans le document de conception.
 *
 * En production, la clé HMAC ne doit jamais résider côté client : le
 * scellement des entrées se fait côté backend, idéalement dans un HSM.
 * Le front ne conserve alors que la capacité de *vérifier* une chaîne
 * déjà scellée.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const BLOC_OCTETS = 64;

function rotr(x: number, n: number): number {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

/** Condensé SHA-256 d'une suite d'octets. */
export function sha256(message: Uint8Array): Uint8Array {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ]);

  // Bourrage : 0x80, puis des zéros, puis la longueur en bits sur 64 bits.
  const longueur = message.length;
  const bourrage = (56 - ((longueur + 1) % BLOC_OCTETS) + BLOC_OCTETS) % BLOC_OCTETS;
  const total = longueur + 1 + bourrage + 8;
  const bloc = new Uint8Array(total);
  bloc.set(message);
  bloc[longueur] = 0x80;

  const vue = new DataView(bloc.buffer);
  const bits = longueur * 8;
  vue.setUint32(total - 8, Math.floor(bits / 0x100000000));
  vue.setUint32(total - 4, bits >>> 0);

  const w = new Uint32Array(64);

  for (let offset = 0; offset < total; offset += BLOC_OCTETS) {
    for (let t = 0; t < 16; t += 1) w[t] = vue.getUint32(offset + t * 4);
    for (let t = 16; t < 64; t += 1) {
      const x = w[t - 15];
      const y = w[t - 2];
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
    }

    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];

    for (let t = 0; t < 64; t += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + K[t] + w[t]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      hh = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }

  const sortie = new Uint8Array(32);
  const vueSortie = new DataView(sortie.buffer);
  for (let i = 0; i < 8; i += 1) vueSortie.setUint32(i * 4, h[i]);
  return sortie;
}

export function encoder(texte: string): Uint8Array {
  return new TextEncoder().encode(texte);
}

export function versHexa(octets: Uint8Array): string {
  let sortie = '';
  for (const octet of octets) sortie += octet.toString(16).padStart(2, '0');
  return sortie;
}

/** Décode une chaîne hexadécimale en octets. Lève si elle est mal formée. */
export function depuisHexa(hexa: string): Uint8Array {
  const propre = hexa.trim().toLowerCase();
  if (propre.length % 2 !== 0 || !/^[0-9a-f]*$/.test(propre)) {
    throw new Error('Chaîne hexadécimale invalide');
  }
  const octets = new Uint8Array(propre.length / 2);
  for (let i = 0; i < octets.length; i += 1) {
    octets[i] = Number.parseInt(propre.slice(i * 2, i * 2 + 2), 16);
  }
  return octets;
}

/**
 * HMAC-SHA256 (RFC 2104) : H((clé ⊕ opad) ‖ H((clé ⊕ ipad) ‖ message)),
 * sur des octets bruts.
 *
 * Le protocole anti-clonage dérive une clé à partir du condensé d'une
 * autre, donc sur des octets qui ne sont pas du texte : passer par des
 * chaînes les corromprait à l'encodage.
 */
export function hmacSha256Octets(cle: Uint8Array, message: Uint8Array): Uint8Array {
  const cleNormalisee = cle.length > BLOC_OCTETS ? sha256(cle) : cle;

  const ipad = new Uint8Array(BLOC_OCTETS).fill(0x36);
  const opad = new Uint8Array(BLOC_OCTETS).fill(0x5c);
  for (let i = 0; i < cleNormalisee.length; i += 1) {
    ipad[i] ^= cleNormalisee[i];
    opad[i] ^= cleNormalisee[i];
  }

  const interne = new Uint8Array(BLOC_OCTETS + message.length);
  interne.set(ipad);
  interne.set(message, BLOC_OCTETS);
  const condenseInterne = sha256(interne);

  const externe = new Uint8Array(BLOC_OCTETS + 32);
  externe.set(opad);
  externe.set(condenseInterne, BLOC_OCTETS);

  return sha256(externe);
}

/** HMAC-SHA256 de deux chaînes, rendu en hexadécimal minuscule. */
export function hmacSha256(cle: string, message: string): string {
  return versHexa(hmacSha256Octets(encoder(cle), encoder(message)));
}

/**
 * Clé de démonstration du journal d'audit.
 *
 * Elle n'existe ici que pour rendre la chaîne d'intégrité vérifiable
 * hors ligne dans la maquette. Sur une installation réelle, elle est
 * détenue par le backend et jamais exposée au navigateur.
 */
export const CLE_AUDIT_DEMO = 'smart-factory-demo-hmac-key-2026';

/** Empreinte courte et lisible d'un HMAC, pour l'affichage en tableau. */
export function abregerHmac(hmac: string, taille = 12): string {
  return hmac.slice(0, taille);
}
