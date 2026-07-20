import { useEffect, useState, type ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { PartAlerte, PointAcces, PointHoraire, PointMonetique } from '@/store/selectors';
import { formaterMontant, formaterNombre } from '@/lib/format';

/* ------------------------------------------------------------------ */
/* Paramètres communs                                                   */
/* ------------------------------------------------------------------ */

/**
 * Palette des séries, reprise des jetons de `index.css` : les
 * graphiques doivent vieillir avec le thème, pas à côté de lui.
 *
 * Le couple bleu/rouge est lisible sous protanopie et deutéranopie —
 * contrairement au couple rouge/vert, qui y devient indistinct. Les
 * teintes sont attribuées dans un ordre fixe : une série garde sa
 * couleur même si les filtres en masquent d'autres, et légende comme
 * infobulle nomment la série (la couleur ne porte jamais seule le sens).
 */
const SERIES = {
  autorises: '#5F9AD9',
  refuses: '#E5534B',
  neutre: '#5F9AD9',
} as const;

const GRILLE = '#2C323B';
const ENCRE_AXE = '#79818E';
/** Fond des cartes : sert de contour aux points actifs et de curseur de survol. */
const SURFACE = '#15181D';
const SURFACE_2 = '#1D2127';

const AXE = {
  tick: { fill: ENCRE_AXE, fontSize: 11 },
  tickLine: false,
  axisLine: { stroke: GRILLE },
} as const;

/** Désactive les animations lorsque le système le demande. */
function useAnimationsAutorisees(): boolean {
  const [autorisees, setAutorisees] = useState(true);

  useEffect(() => {
    const requete = window.matchMedia('(prefers-reduced-motion: reduce)');
    const appliquer = () => setAutorisees(!requete.matches);
    appliquer();
    requete.addEventListener('change', appliquer);
    return () => requete.removeEventListener('change', appliquer);
  }, []);

  return autorisees;
}

/* ------------------------------------------------------------------ */
/* Info-bulle                                                           */
/* ------------------------------------------------------------------ */

interface LigneBulle {
  name?: string;
  value?: number | string;
  color?: string;
  dataKey?: string | number;
}

function Bulle({
  active,
  payload,
  label,
  formateur,
}: {
  active?: boolean;
  payload?: LigneBulle[];
  label?: string;
  formateur?: (valeur: number, cle: string) => string;
}) {
  if (!active || !payload?.length) return null;

  return (
    <div className="rounded-lg border border-border-strong bg-surface-2 px-3 py-2 shadow-overlay">
      <p className="mb-1.5 text-xs font-medium text-text">{label}</p>
      <ul className="flex flex-col gap-1">
        {payload.map((ligne, index) => (
          <li key={index} className="flex items-center gap-2 text-xs">
            <span
              aria-hidden="true"
              className="size-2 shrink-0 rounded-sm"
              style={{ background: ligne.color }}
            />
            <span className="text-text-muted">{ligne.name}</span>
            <span className="ml-auto font-medium tabular text-text">
              {formateur && typeof ligne.value === 'number'
                ? formateur(ligne.value, String(ligne.dataKey))
                : ligne.value}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Légende textuelle : l'identité d'une série ne repose jamais sur la seule couleur. */
function LegendeSeries({ payload }: { payload?: Array<{ value: string; color: string }> }) {
  if (!payload) return null;
  return (
    <ul className="flex flex-wrap items-center justify-center gap-4 pt-2">
      {payload.map((entree) => (
        <li key={entree.value} className="flex items-center gap-1.5 text-xs text-text-muted">
          <span
            aria-hidden="true"
            className="h-0.5 w-3 rounded-full"
            style={{ background: entree.color }}
          />
          {entree.value}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Cadre commun                                                         */
/* ------------------------------------------------------------------ */

function Cadre({
  hauteur = 260,
  resume,
  children,
}: {
  hauteur?: number;
  /** Résumé lu par les lecteurs d'écran à la place du graphique. */
  resume: string;
  children: ReactNode;
}) {
  return (
    <figure className="m-0">
      <p className="sr-only">{resume}</p>
      <div style={{ height: hauteur }} aria-hidden="true">
        <ResponsiveContainer width="100%" height="100%">
          {children as never}
        </ResponsiveContainer>
      </div>
    </figure>
  );
}

/* ------------------------------------------------------------------ */
/* Tendance des accès — deux séries                                     */
/* ------------------------------------------------------------------ */

export function CourbeAcces({ donnees }: { donnees: PointAcces[] }) {
  const anime = useAnimationsAutorisees();
  const totalAutorises = donnees.reduce((s, p) => s + p.autorises, 0);
  const totalRefuses = donnees.reduce((s, p) => s + p.refuses, 0);

  return (
    <Cadre
      resume={`Évolution des badgeages sur ${donnees.length} jours : ${totalAutorises} accès autorisés et ${totalRefuses} refusés au total.`}
    >
      <LineChart data={donnees} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
        <CartesianGrid stroke={GRILLE} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="libelle" {...AXE} minTickGap={16} />
        <YAxis {...AXE} width={48} allowDecimals={false} />
        <Tooltip
          cursor={{ stroke: GRILLE }}
          content={<Bulle formateur={(v) => formaterNombre(v)} />}
        />
        <Legend content={<LegendeSeries />} />
        <Line
          type="monotone"
          dataKey="autorises"
          name="Accès autorisés"
          stroke={SERIES.autorises}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: SURFACE }}
          isAnimationActive={anime}
        />
        <Line
          type="monotone"
          dataKey="refuses"
          name="Accès refusés"
          stroke={SERIES.refuses}
          strokeWidth={2}
          dot={false}
          activeDot={{ r: 4, strokeWidth: 2, stroke: SURFACE }}
          isAnimationActive={anime}
        />
      </LineChart>
    </Cadre>
  );
}

/* ------------------------------------------------------------------ */
/* Répartition horaire — série unique                                   */
/* ------------------------------------------------------------------ */

export function HistogrammeHoraire({ donnees }: { donnees: PointHoraire[] }) {
  const anime = useAnimationsAutorisees();
  const pointe = donnees.reduce((max, p) => (p.passages > max.passages ? p : max), donnees[0]);

  return (
    <Cadre
      hauteur={220}
      resume={`Badgeages par heure sur les dernières 24 heures. Pic d'activité à ${pointe?.heure ?? '—'} avec ${pointe?.passages ?? 0} passages.`}
    >
      <BarChart data={donnees} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
        <CartesianGrid stroke={GRILLE} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="heure" {...AXE} interval={2} />
        <YAxis {...AXE} width={48} allowDecimals={false} />
        <Tooltip
          cursor={{ fill: SURFACE_2 }}
          content={<Bulle formateur={(v) => `${formaterNombre(v)} passages`} />}
        />
        <Bar
          dataKey="passages"
          name="Passages"
          fill={SERIES.neutre}
          radius={[4, 4, 0, 0]}
          isAnimationActive={anime}
        />
      </BarChart>
    </Cadre>
  );
}

/* ------------------------------------------------------------------ */
/* Alertes par type — barres horizontales                               */
/* ------------------------------------------------------------------ */

export function BarresAlertes({ donnees }: { donnees: PartAlerte[] }) {
  const anime = useAnimationsAutorisees();
  if (donnees.length === 0) return null;

  return (
    <Cadre
      hauteur={Math.max(180, donnees.length * 38)}
      resume={`Répartition des alertes par type : ${donnees
        .map((d) => `${d.libelle}, ${d.valeur}`)
        .join(' ; ')}.`}
    >
      <BarChart
        data={donnees}
        layout="vertical"
        margin={{ top: 4, right: 32, bottom: 4, left: 4 }}
      >
        <CartesianGrid stroke={GRILLE} strokeDasharray="3 3" horizontal={false} />
        <XAxis type="number" {...AXE} allowDecimals={false} />
        <YAxis
          type="category"
          dataKey="libelle"
          {...AXE}
          width={150}
          tick={{ fill: ENCRE_AXE, fontSize: 11 }}
        />
        <Tooltip
          cursor={{ fill: SURFACE_2 }}
          content={<Bulle formateur={(v) => `${formaterNombre(v)} alertes`} />}
        />
        <Bar dataKey="valeur" name="Alertes" radius={[0, 4, 4, 0]} isAnimationActive={anime}>
          {donnees.map((entree) => (
            <Cell key={entree.type} fill={SERIES.neutre} />
          ))}
        </Bar>
      </BarChart>
    </Cadre>
  );
}

/* ------------------------------------------------------------------ */
/* Monétique — aire, série unique                                       */
/* ------------------------------------------------------------------ */

export function AireMonetique({ donnees }: { donnees: PointMonetique[] }) {
  const anime = useAnimationsAutorisees();
  const total = donnees.reduce((s, p) => s + p.montant, 0);

  return (
    <Cadre
      resume={`Chiffre d'affaires interne sur ${donnees.length} jours, ${formaterMontant(total)} au total.`}
    >
      <AreaChart data={donnees} margin={{ top: 8, right: 8, bottom: 0, left: 4 }}>
        <defs>
          <linearGradient id="degradeMonetique" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={SERIES.neutre} stopOpacity={0.35} />
            <stop offset="100%" stopColor={SERIES.neutre} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid stroke={GRILLE} strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="libelle" {...AXE} minTickGap={16} />
        <YAxis
          {...AXE}
          width={62}
          tickFormatter={(valeur: number) =>
            valeur >= 1000 ? `${Math.round(valeur / 1000)} k` : String(valeur)
          }
        />
        <Tooltip
          cursor={{ stroke: GRILLE }}
          content={<Bulle formateur={(v) => formaterMontant(v)} />}
        />
        <Area
          type="monotone"
          dataKey="montant"
          name="Encaissements"
          stroke={SERIES.neutre}
          strokeWidth={2}
          fill="url(#degradeMonetique)"
          isAnimationActive={anime}
        />
      </AreaChart>
    </Cadre>
  );
}
