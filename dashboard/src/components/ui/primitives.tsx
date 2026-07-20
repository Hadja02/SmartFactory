import type {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';
import { useId } from 'react';

/** Concatène des classes en ignorant les valeurs falsy. */
export function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

/* ------------------------------------------------------------------ */
/* Bouton                                                               */
/* ------------------------------------------------------------------ */

type VarianteBouton = 'primaire' | 'secondaire' | 'danger' | 'fantome';
type TailleBouton = 'sm' | 'md';

const VARIANTES: Record<VarianteBouton, string> = {
  primaire:
    'bg-accent-strong text-white hover:bg-accent-strong-hover active:bg-accent-strong font-semibold shadow-raised',
  secondaire:
    'bg-surface-2 text-text border border-border-strong hover:bg-surface-3 hover:border-border-hover',
  danger: 'bg-danger-strong text-white hover:bg-danger-strong-hover active:bg-danger-strong font-semibold',
  fantome: 'text-text-muted hover:text-text hover:bg-surface-2 border border-transparent',
};

const TAILLES: Record<TailleBouton, string> = {
  sm: 'h-9 px-3 text-sm gap-1.5',
  md: 'h-11 px-4 text-sm gap-2',
};

interface ProprietesBouton extends ButtonHTMLAttributes<HTMLButtonElement> {
  variante?: VarianteBouton;
  taille?: TailleBouton;
  /** Affiche un indicateur d'activité et neutralise le bouton. */
  chargement?: boolean;
  iconeGauche?: ReactNode;
}

export function Bouton({
  variante = 'secondaire',
  taille = 'md',
  chargement = false,
  iconeGauche,
  className,
  children,
  disabled,
  ...reste
}: ProprietesBouton) {
  return (
    <button
      type="button"
      disabled={disabled || chargement}
      aria-busy={chargement || undefined}
      className={cx(
        'inline-flex items-center justify-center rounded-lg transition-colors duration-150',
        'cursor-pointer whitespace-nowrap',
        'disabled:cursor-not-allowed disabled:opacity-45',
        VARIANTES[variante],
        TAILLES[taille],
        className,
      )}
      {...reste}
    >
      {chargement ? (
        <span
          aria-hidden="true"
          className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : (
        iconeGauche
      )}
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ */
/* Champs de formulaire                                                 */
/* ------------------------------------------------------------------ */

interface ProprietesChamp {
  label: string;
  /** Texte d'aide persistant, affiché sous le champ. */
  aide?: string;
  erreur?: string;
  obligatoire?: boolean;
  children: (proprietes: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
}

/**
 * Enveloppe un champ avec son label visible, son aide et son erreur.
 * Le label est toujours rendu : un placeholder seul ne suffit pas.
 */
export function Champ({ label, aide, erreur, obligatoire, children }: ProprietesChamp) {
  const id = useId();
  const idAide = aide ? `${id}-aide` : undefined;
  const idErreur = erreur ? `${id}-erreur` : undefined;
  const decrit = [idErreur, idAide].filter(Boolean).join(' ') || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium text-text">
        {label}
        {obligatoire && (
          <span className="ml-1 text-danger" aria-hidden="true">
            *
          </span>
        )}
        {obligatoire && <span className="sr-only"> (obligatoire)</span>}
      </label>

      {children({ id, 'aria-describedby': decrit, 'aria-invalid': erreur ? true : undefined })}

      {erreur && (
        <p id={idErreur} role="alert" className="text-sm text-danger">
          {erreur}
        </p>
      )}
      {aide && !erreur && (
        <p id={idAide} className="text-xs text-text-dim">
          {aide}
        </p>
      )}
    </div>
  );
}

const STYLE_SAISIE =
  'h-11 w-full rounded-lg border bg-surface-2 px-3 text-sm text-text placeholder:text-text-dim ' +
  'border-border-strong transition-colors duration-150 hover:border-border-hover ' +
  'focus:border-accent focus:outline-none focus-visible:outline-none ' +
  'disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-danger';

export function Saisie({ className, ...reste }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(STYLE_SAISIE, className)} {...reste} />;
}

export function ZoneTexte({
  className,
  ...reste
}: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      className={cx(STYLE_SAISIE, 'h-auto min-h-24 resize-y py-2.5 leading-relaxed', className)}
      {...reste}
    />
  );
}

export function Liste({
  className,
  children,
  ...reste
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx(STYLE_SAISIE, 'cursor-pointer pr-8', className)} {...reste}>
      {children}
    </select>
  );
}

/* ------------------------------------------------------------------ */
/* Barre de recherche                                                   */
/* ------------------------------------------------------------------ */

interface ProprietesRecherche {
  valeur: string;
  onChange: (valeur: string) => void;
  placeholder?: string;
  /** Libellé accessible, masqué visuellement. */
  label: string;
  className?: string;
}

export function Recherche({
  valeur,
  onChange,
  placeholder,
  label,
  className,
}: ProprietesRecherche) {
  const id = useId();
  return (
    <div className={cx('relative', className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-text-dim"
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" strokeLinecap="round" />
      </svg>
      <input
        id={id}
        type="search"
        value={valeur}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className={cx(STYLE_SAISIE, 'pl-9')}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Onglets                                                              */
/* ------------------------------------------------------------------ */

interface ProprietesOnglets<T extends string> {
  onglets: Array<{ cle: T; libelle: string; compteur?: number }>;
  actif: T;
  onChange: (cle: T) => void;
  label: string;
}

export function Onglets<T extends string>({
  onglets,
  actif,
  onChange,
  label,
}: ProprietesOnglets<T>) {
  return (
    <div
      role="tablist"
      aria-label={label}
      className="flex flex-wrap gap-1 border-b border-border"
    >
      {onglets.map((onglet) => {
        const selectionne = onglet.cle === actif;
        return (
          <button
            key={onglet.cle}
            role="tab"
            type="button"
            aria-selected={selectionne}
            onClick={() => onChange(onglet.cle)}
            className={cx(
              'relative -mb-px cursor-pointer rounded-t-lg px-3 py-2.5 text-sm transition-colors duration-150',
              'border-b-2',
              selectionne
                ? 'border-accent font-medium text-text'
                : 'border-transparent text-text-muted hover:border-border-strong hover:text-text',
            )}
          >
            {onglet.libelle}
            {onglet.compteur !== undefined && (
              <span
                className={cx(
                  'ml-2 rounded-full px-1.5 py-0.5 text-xs tabular',
                  selectionne ? 'bg-accent-soft text-accent' : 'bg-surface-2 text-text-dim',
                )}
              >
                {onglet.compteur}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
