/** Formatage localisé (fr-FR) des dates, montants et durées. */

const dateHeure = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

const heureMinuteSeconde = new Intl.DateTimeFormat('fr-FR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

const heureMinute = new Intl.DateTimeFormat('fr-FR', {
  hour: '2-digit',
  minute: '2-digit',
});

const dateCourte = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});

const dateLongue = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const montantFcfa = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'XOF',
  maximumFractionDigits: 0,
});

const nombre = new Intl.NumberFormat('fr-FR');

export const formaterDateHeure = (iso: string) => dateHeure.format(new Date(iso));
export const formaterHeure = (iso: string) => heureMinute.format(new Date(iso));
export const formaterHeurePrecise = (iso: string) =>
  heureMinuteSeconde.format(new Date(iso));
export const formaterDate = (iso: string) => dateCourte.format(new Date(iso));
export const formaterDateLongue = (iso: string) =>
  dateLongue.format(new Date(iso));
export const formaterMontant = (valeur: number) => montantFcfa.format(valeur);
export const formaterNombre = (valeur: number) => nombre.format(valeur);

/** Durée en minutes vers « 7 h 45 » ou « 45 min ». */
export function formaterDuree(minutes: number | null): string {
  if (minutes === null) return '—';
  const heures = Math.floor(minutes / 60);
  const reste = Math.round(minutes % 60);
  if (heures === 0) return `${reste} min`;
  return reste === 0 ? `${heures} h` : `${heures} h ${String(reste).padStart(2, '0')}`;
}

/** Écart lisible par rapport à maintenant : « il y a 5 min ». */
export function formaterRelatif(iso: string, maintenant = Date.now()): string {
  const secondes = Math.round((maintenant - new Date(iso).getTime()) / 1000);
  if (secondes < 5) return "à l'instant";
  if (secondes < 60) return `il y a ${secondes} s`;
  const minutes = Math.round(secondes / 60);
  if (minutes < 60) return `il y a ${minutes} min`;
  const heures = Math.round(minutes / 60);
  if (heures < 24) return `il y a ${heures} h`;
  const jours = Math.round(heures / 24);
  return jours === 1 ? 'hier' : `il y a ${jours} j`;
}

/** Clé de jour « 2026-07-18 » en heure locale. */
export function cleJour(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const mois = String(d.getMonth() + 1).padStart(2, '0');
  const jour = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mois}-${jour}`;
}

/** Minutes écoulées depuis minuit, pour comparer à une plage « 08:00 ». */
export function minutesDepuisMinuit(date: Date): number {
  return date.getHours() * 60 + date.getMinutes();
}

/** Convertit « 08:30 » en minutes depuis minuit. */
export function heureEnMinutes(heure: string): number {
  const [h, m] = heure.split(':').map(Number);
  return h * 60 + m;
}

/**
 * Initiales d'affichage. Le second terme est facultatif : une session
 * ouverte par l'API s'identifie par un matricule d'un seul tenant, sans
 * prénom ni nom à séparer.
 */
export function initiales(prenom: string, nom = ''): string {
  const premiere = prenom.charAt(0);
  const seconde = nom.charAt(0) || prenom.charAt(1);
  return `${premiere}${seconde}`.toUpperCase();
}
