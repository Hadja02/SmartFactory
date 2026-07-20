import type { ReactNode } from 'react';
import { useCallback, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Bouton, cx } from './primitives';
import { useStore } from '@/store/useStore';
import type { TonToast } from '@/types';

/* ------------------------------------------------------------------ */
/* Piégeage du focus                                                    */
/* ------------------------------------------------------------------ */

const SELECTEUR_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Confine le focus dans le conteneur tant qu'il est monté, et le restitue
 * à l'élément d'origine à la fermeture.
 */
function usePiegeFocus(actif: boolean, onFermer: () => void) {
  const conteneur = useRef<HTMLDivElement>(null);
  const origine = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!actif) return;
    origine.current = document.activeElement as HTMLElement | null;

    const premier = conteneur.current?.querySelector<HTMLElement>(SELECTEUR_FOCUSABLE);
    premier?.focus();

    function surTouche(evenement: KeyboardEvent) {
      if (evenement.key === 'Escape') {
        evenement.stopPropagation();
        onFermer();
        return;
      }
      if (evenement.key !== 'Tab' || !conteneur.current) return;

      const cibles = Array.from(
        conteneur.current.querySelectorAll<HTMLElement>(SELECTEUR_FOCUSABLE),
      ).filter((element) => element.offsetParent !== null);
      if (cibles.length === 0) return;

      const premierElement = cibles[0];
      const dernier = cibles[cibles.length - 1];

      if (evenement.shiftKey && document.activeElement === premierElement) {
        evenement.preventDefault();
        dernier.focus();
      } else if (!evenement.shiftKey && document.activeElement === dernier) {
        evenement.preventDefault();
        premierElement.focus();
      }
    }

    document.addEventListener('keydown', surTouche, true);
    const debordement = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', surTouche, true);
      document.body.style.overflow = debordement;
      origine.current?.focus();
    };
  }, [actif, onFermer]);

  return conteneur;
}

/* ------------------------------------------------------------------ */
/* Boîte de dialogue                                                    */
/* ------------------------------------------------------------------ */

interface ProprietesDialogue {
  ouvert: boolean;
  onFermer: () => void;
  titre: string;
  description?: string;
  children: ReactNode;
  pied?: ReactNode;
  taille?: 'sm' | 'md' | 'lg';
}

export function Dialogue({
  ouvert,
  onFermer,
  titre,
  description,
  children,
  pied,
  taille = 'md',
}: ProprietesDialogue) {
  const conteneur = usePiegeFocus(ouvert, onFermer);
  if (!ouvert) return null;

  const largeur = { sm: 'max-w-md', md: 'max-w-2xl', lg: 'max-w-4xl' }[taille];

  return createPortal(
    <div className="fixed inset-0 z-100 flex items-end justify-center p-0 sm:items-center sm:p-4">
      {/* Voile assez opaque pour isoler le contenu au premier plan. */}
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-sm animate-fade-in"
        onClick={onFermer}
        aria-hidden="true"
      />
      <div
        ref={conteneur}
        role="dialog"
        aria-modal="true"
        aria-labelledby="titre-dialogue"
        aria-describedby={description ? 'description-dialogue' : undefined}
        className={cx(
          'relative flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-card sm:rounded-card',
          'border border-border-strong bg-surface shadow-overlay animate-scale-in',
          largeur,
        )}
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="titre-dialogue" className="text-base font-semibold text-text">
              {titre}
            </h2>
            {description && (
              <p id="description-dialogue" className="mt-1 text-sm text-text-dim">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onFermer}
            aria-label="Fermer la boîte de dialogue"
            className="-m-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-text-dim transition-colors duration-150 hover:bg-surface-2 hover:text-text"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              className="size-5"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {pied && (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-2/50 px-5 py-3">
            {pied}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Confirmation d'action destructrice                                   */
/* ------------------------------------------------------------------ */

interface ProprietesConfirmation {
  ouvert: boolean;
  onFermer: () => void;
  onConfirmer: () => void;
  titre: string;
  message: string;
  libelleConfirmation?: string;
  destructif?: boolean;
}

export function Confirmation({
  ouvert,
  onFermer,
  onConfirmer,
  titre,
  message,
  libelleConfirmation = 'Confirmer',
  destructif = true,
}: ProprietesConfirmation) {
  const confirmer = useCallback(() => {
    onConfirmer();
    onFermer();
  }, [onConfirmer, onFermer]);

  return (
    <Dialogue
      ouvert={ouvert}
      onFermer={onFermer}
      titre={titre}
      taille="sm"
      pied={
        <>
          <Bouton variante="fantome" onClick={onFermer}>
            Annuler
          </Bouton>
          <Bouton variante={destructif ? 'danger' : 'primaire'} onClick={confirmer}>
            {libelleConfirmation}
          </Bouton>
        </>
      }
    >
      <p className="text-sm leading-relaxed text-text-muted">{message}</p>
    </Dialogue>
  );
}

/* ------------------------------------------------------------------ */
/* Panneau latéral                                                      */
/* ------------------------------------------------------------------ */

interface ProprietesTiroir {
  ouvert: boolean;
  onFermer: () => void;
  titre: string;
  soustitre?: string;
  children: ReactNode;
  pied?: ReactNode;
}

export function Tiroir({
  ouvert,
  onFermer,
  titre,
  soustitre,
  children,
  pied,
}: ProprietesTiroir) {
  const conteneur = usePiegeFocus(ouvert, onFermer);
  if (!ouvert) return null;

  return createPortal(
    <div className="fixed inset-0 z-100 flex justify-end">
      <div
        className="absolute inset-0 bg-black/65 backdrop-blur-sm animate-fade-in"
        onClick={onFermer}
        aria-hidden="true"
      />
      <div
        ref={conteneur}
        role="dialog"
        aria-modal="true"
        aria-labelledby="titre-tiroir"
        className="relative flex h-full w-full max-w-xl flex-col border-l border-border-strong bg-surface shadow-overlay animate-slide-in"
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2 id="titre-tiroir" className="text-base font-semibold text-text">
              {titre}
            </h2>
            {soustitre && <p className="mt-0.5 text-sm text-text-dim">{soustitre}</p>}
          </div>
          <button
            type="button"
            onClick={onFermer}
            aria-label="Fermer le panneau"
            className="-m-2 grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-text-dim transition-colors duration-150 hover:bg-surface-2 hover:text-text"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              className="size-5"
            >
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {pied && (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-surface-2/50 px-5 py-3">
            {pied}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Notifications transitoires                                           */
/* ------------------------------------------------------------------ */

const TONS_TOAST: Record<TonToast, { classe: string; icone: ReactNode }> = {
  succes: {
    classe: 'border-success/40 bg-success-soft',
    icone: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="size-4 text-success" aria-hidden="true">
        <path d="m5 13 4 4L19 7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    ),
  },
  erreur: {
    classe: 'border-danger/40 bg-danger-soft',
    icone: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="size-4 text-danger" aria-hidden="true">
        <path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" />
      </svg>
    ),
  },
  attention: {
    classe: 'border-warning/40 bg-warning-soft',
    icone: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="size-4 text-warning" aria-hidden="true">
        <path d="M12 9v4M12 17h.01" strokeLinecap="round" />
        <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
      </svg>
    ),
  },
  info: {
    classe: 'border-accent/40 bg-accent-soft',
    icone: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="size-4 text-accent" aria-hidden="true">
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v5M12 8h.01" strokeLinecap="round" />
      </svg>
    ),
  },
};

/**
 * File de notifications. `aria-live="polite"` annonce le contenu sans
 * voler le focus de l'utilisateur.
 */
export function FileNotifications() {
  const toasts = useStore((etat) => etat.toasts);
  const retirer = useStore((etat) => etat.retirerToast);

  return createPortal(
    <div
      aria-live="polite"
      aria-relevant="additions"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-200 flex flex-col items-center gap-2 p-4 sm:inset-x-auto sm:right-0 sm:items-end"
    >
      {toasts.map((toast) => {
        const ton = TONS_TOAST[toast.ton];
        return (
          <div
            key={toast.id}
            className={cx(
              'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-lg border px-4 py-3',
              'shadow-overlay backdrop-blur-sm animate-slide-in',
              ton.classe,
            )}
          >
            <span className="mt-0.5 shrink-0">{ton.icone}</span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-text">{toast.titre}</p>
              {toast.message && (
                <p className="mt-0.5 text-xs leading-relaxed text-text-muted">
                  {toast.message}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => retirer(toast.id)}
              aria-label="Masquer la notification"
              className="-m-1.5 grid size-8 shrink-0 cursor-pointer place-items-center rounded text-text-dim transition-colors duration-150 hover:text-text"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3.5" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        );
      })}
    </div>,
    document.body,
  );
}
