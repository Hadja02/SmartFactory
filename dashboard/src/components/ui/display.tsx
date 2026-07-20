import type { ReactNode } from 'react';
import { cx } from './primitives';

/* ------------------------------------------------------------------ */
/* Carte                                                                */
/* ------------------------------------------------------------------ */

interface ProprietesCarte {
  titre?: string;
  soustitre?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Retire le padding interne, pour les tableaux pleine largeur. */
  sansPadding?: boolean;
}

export function Panneau({
  titre,
  soustitre,
  actions,
  children,
  className,
  sansPadding,
}: ProprietesCarte) {
  return (
    <section
      className={cx(
        'rounded-card border border-border bg-surface shadow-raised',
        className,
      )}
    >
      {(titre || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            {titre && <h2 className="text-sm font-semibold text-text">{titre}</h2>}
            {soustitre && (
              <p className="mt-0.5 text-xs text-text-dim">{soustitre}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={sansPadding ? '' : 'p-4 sm:p-5'}>{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Étiquette de statut                                                  */
/* ------------------------------------------------------------------ */

export type TonEtiquette =
  | 'neutre'
  | 'succes'
  | 'attention'
  | 'danger'
  | 'info'
  | 'ia';

const TONS: Record<TonEtiquette, string> = {
  neutre: 'bg-surface-3 text-text-muted border-border-strong',
  succes: 'bg-success-soft text-success border-success/30',
  attention: 'bg-warning-soft text-warning border-warning/30',
  danger: 'bg-danger-soft text-danger border-danger/30',
  info: 'bg-accent-soft text-accent border-accent/30',
  ia: 'bg-ai-soft text-ai border-ai/30',
};

interface ProprietesEtiquette {
  ton?: TonEtiquette;
  children: ReactNode;
  /** Pastille colorée en tête — la couleur ne porte jamais seule le sens. */
  pastille?: boolean;
  className?: string;
}

export function Etiquette({
  ton = 'neutre',
  children,
  pastille,
  className,
}: ProprietesEtiquette) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        TONS[ton],
        className,
      )}
    >
      {pastille && (
        <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      )}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Indicateur chiffré                                                   */
/* ------------------------------------------------------------------ */

interface ProprietesIndicateur {
  libelle: string;
  valeur: string | number;
  unite?: string;
  detail?: string;
  icone?: ReactNode;
  ton?: TonEtiquette;
  /** Évolution en pourcentage par rapport à la période précédente. */
  evolution?: number;
}

export function Indicateur({
  libelle,
  valeur,
  unite,
  detail,
  icone,
  ton = 'neutre',
  evolution,
}: ProprietesIndicateur) {
  const couleurValeur =
    ton === 'danger'
      ? 'text-danger'
      : ton === 'attention'
        ? 'text-warning'
        : ton === 'succes'
          ? 'text-success'
          : ton === 'info'
            ? 'text-accent'
            : ton === 'ia'
              ? 'text-ai'
              : 'text-text';

  return (
    <div className="rounded-card border border-border bg-surface p-4 shadow-raised">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
          {libelle}
        </p>
        {icone && <span className="shrink-0 text-text-dim">{icone}</span>}
      </div>

      <p className="mt-2 flex items-baseline gap-1.5">
        <span className={cx('text-2xl font-semibold tabular', couleurValeur)}>
          {valeur}
        </span>
        {unite && <span className="text-sm text-text-dim">{unite}</span>}
      </p>

      {(detail || evolution !== undefined) && (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-text-dim">
          {evolution !== undefined && (
            <span
              className={cx(
                'inline-flex items-center gap-0.5 font-medium tabular',
                evolution >= 0 ? 'text-success' : 'text-danger',
              )}
            >
              <span aria-hidden="true">{evolution >= 0 ? '▲' : '▼'}</span>
              {Math.abs(evolution).toFixed(1)} %
            </span>
          )}
          {detail}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Jauge de score IA                                                    */
/* ------------------------------------------------------------------ */

interface ProprietesScore {
  score: number;
  /** Affiche la valeur chiffrée à côté de la jauge. */
  avecValeur?: boolean;
  className?: string;
}

/** Jauge du score d'anomalie : vert sous 40, ambre sous 70, rouge au-delà. */
export function JaugeScore({ score, avecValeur = true, className }: ProprietesScore) {
  const couleur =
    score >= 70 ? 'bg-danger' : score >= 40 ? 'bg-warning' : 'bg-success';
  const libelle = score >= 70 ? 'anormal' : score >= 40 ? 'à surveiller' : 'normal';

  return (
    <div className={cx('flex items-center gap-2', className)}>
      <div
        className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-3"
        role="meter"
        aria-valuenow={score}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Score d'anomalie ${score} sur 100 — ${libelle}`}
      >
        <div
          className={cx('h-full rounded-full transition-all duration-300', couleur)}
          style={{ width: `${Math.max(2, score)}%` }}
        />
      </div>
      {avecValeur && (
        <span className="w-8 text-xs tabular text-text-muted">{score}</span>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Pastille de niveau de sécurité                                       */
/* ------------------------------------------------------------------ */

const TONS_NIVEAU: Record<number, TonEtiquette> = {
  1: 'neutre',
  2: 'info',
  3: 'attention',
  4: 'danger',
};

export function NiveauZone({ niveau, libelle }: { niveau: number; libelle: string }) {
  return (
    <Etiquette ton={TONS_NIVEAU[niveau] ?? 'neutre'}>
      N{niveau} · {libelle}
    </Etiquette>
  );
}

/* ------------------------------------------------------------------ */
/* Avatar                                                               */
/* ------------------------------------------------------------------ */

export function Avatar({
  initiales,
  taille = 'md',
}: {
  initiales: string;
  taille?: 'sm' | 'md' | 'lg';
}) {
  const dimensions = {
    sm: 'size-7 text-xs',
    md: 'size-9 text-sm',
    lg: 'size-12 text-base',
  }[taille];

  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-flex shrink-0 items-center justify-center rounded-full',
        'bg-surface-3 font-medium text-text-muted select-none',
        dimensions,
      )}
    >
      {initiales}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* États vides et de chargement                                         */
/* ------------------------------------------------------------------ */

interface ProprietesEtatVide {
  titre: string;
  message: string;
  icone?: ReactNode;
  action?: ReactNode;
}

export function EtatVide({ titre, message, icone, action }: ProprietesEtatVide) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      {icone && <span className="text-text-dim">{icone}</span>}
      <div>
        <p className="font-medium text-text">{titre}</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-text-dim">{message}</p>
      </div>
      {action}
    </div>
  );
}

export function Squelette({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cx('animate-pulse rounded-md bg-surface-2', className)}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Valeur monospace (UID, HMAC, référence)                              */
/* ------------------------------------------------------------------ */

export function Mono({
  children,
  className,
  titre,
}: {
  children: ReactNode;
  className?: string;
  titre?: string;
}) {
  return (
    <span
      title={titre}
      className={cx('font-mono text-[0.8125rem] tracking-tight', className)}
    >
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Ligne de définition (libellé / valeur)                               */
/* ------------------------------------------------------------------ */

export function LigneDefinition({
  libelle,
  children,
}: {
  libelle: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border py-2 last:border-0">
      <dt className="text-sm text-text-dim">{libelle}</dt>
      <dd className="text-sm font-medium text-text">{children}</dd>
    </div>
  );
}
