import type { ReactNode } from 'react';
import { useMemo, useState } from 'react';
import { cx } from './primitives';
import { EtatVide } from './display';

export interface Colonne<T> {
  cle: string;
  entete: string;
  rendu: (ligne: T) => ReactNode;
  /** Valeur utilisée pour le tri ; sa présence rend la colonne triable. */
  valeurTri?: (ligne: T) => string | number;
  aligne?: 'gauche' | 'droite' | 'centre';
  /** Masque la colonne sous 1024 px pour préserver la lisibilité. */
  secondaire?: boolean;
  largeur?: string;
}

interface ProprietesTableau<T> {
  colonnes: Array<Colonne<T>>;
  lignes: T[];
  cleLigne: (ligne: T) => string;
  /** Rend la ligne cliquable (ouverture d'un détail). */
  onLigneClick?: (ligne: T) => void;
  /** Libellé accessible du tableau. */
  legende: string;
  videTitre?: string;
  videMessage?: string;
  /** 0 désactive la pagination. */
  parPage?: number;
  triInitial?: { cle: string; sens: 'asc' | 'desc' };
}

const ALIGNEMENTS = {
  gauche: 'text-left',
  droite: 'text-right',
  centre: 'text-center',
} as const;

export function Tableau<T>({
  colonnes,
  lignes,
  cleLigne,
  onLigneClick,
  legende,
  videTitre = 'Aucun résultat',
  videMessage = 'Aucune donnée ne correspond aux filtres sélectionnés.',
  parPage = 15,
  triInitial,
}: ProprietesTableau<T>) {
  const [tri, setTri] = useState<{ cle: string; sens: 'asc' | 'desc' } | null>(
    triInitial ?? null,
  );
  const [page, setPage] = useState(0);

  const lignesTriees = useMemo(() => {
    if (!tri) return lignes;
    const colonne = colonnes.find((c) => c.cle === tri.cle);
    if (!colonne?.valeurTri) return lignes;

    const facteur = tri.sens === 'asc' ? 1 : -1;
    return [...lignes].sort((a, b) => {
      const va = colonne.valeurTri!(a);
      const vb = colonne.valeurTri!(b);
      if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * facteur;
      return String(va).localeCompare(String(vb), 'fr') * facteur;
    });
  }, [lignes, tri, colonnes]);

  const nbPages = parPage > 0 ? Math.ceil(lignesTriees.length / parPage) : 1;
  const pageCourante = Math.min(page, Math.max(0, nbPages - 1));
  const visibles =
    parPage > 0
      ? lignesTriees.slice(pageCourante * parPage, (pageCourante + 1) * parPage)
      : lignesTriees;

  function basculerTri(cle: string) {
    setPage(0);
    setTri((courant) =>
      courant?.cle === cle
        ? { cle, sens: courant.sens === 'asc' ? 'desc' : 'asc' }
        : { cle, sens: 'asc' },
    );
  }

  if (lignes.length === 0) {
    return <EtatVide titre={videTitre} message={videMessage} />;
  }

  return (
    <div>
      {/* Le défilement horizontal reste confiné au tableau : la page
          elle-même ne défile jamais latéralement. */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] border-collapse text-sm">
          <caption className="sr-only">{legende}</caption>
          <thead>
            <tr className="border-b border-border">
              {colonnes.map((colonne) => {
                const triable = Boolean(colonne.valeurTri);
                const actif = tri?.cle === colonne.cle;
                return (
                  <th
                    key={colonne.cle}
                    scope="col"
                    style={colonne.largeur ? { width: colonne.largeur } : undefined}
                    aria-sort={
                      actif
                        ? tri!.sens === 'asc'
                          ? 'ascending'
                          : 'descending'
                        : triable
                          ? 'none'
                          : undefined
                    }
                    className={cx(
                      'px-3 py-2.5 text-xs font-medium tracking-wide text-text-muted uppercase',
                      ALIGNEMENTS[colonne.aligne ?? 'gauche'],
                      colonne.secondaire && 'hidden lg:table-cell',
                    )}
                  >
                    {triable ? (
                      <button
                        type="button"
                        onClick={() => basculerTri(colonne.cle)}
                        className={cx(
                          'inline-flex cursor-pointer items-center gap-1 rounded transition-colors duration-150 hover:text-text',
                          actif && 'text-text',
                        )}
                      >
                        {colonne.entete}
                        <span aria-hidden="true" className="text-[0.625rem]">
                          {actif ? (tri!.sens === 'asc' ? '▲' : '▼') : '⇅'}
                        </span>
                      </button>
                    ) : (
                      colonne.entete
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {visibles.map((ligne) => (
              <tr
                key={cleLigne(ligne)}
                onClick={onLigneClick ? () => onLigneClick(ligne) : undefined}
                tabIndex={onLigneClick ? 0 : undefined}
                role={onLigneClick ? 'button' : undefined}
                onKeyDown={
                  onLigneClick
                    ? (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onLigneClick(ligne);
                        }
                      }
                    : undefined
                }
                className={cx(
                  'border-b border-border/60 transition-colors duration-150 last:border-0',
                  onLigneClick && 'cursor-pointer hover:bg-surface-2',
                )}
              >
                {colonnes.map((colonne) => (
                  <td
                    key={colonne.cle}
                    className={cx(
                      'px-3 py-2.5 align-middle',
                      ALIGNEMENTS[colonne.aligne ?? 'gauche'],
                      colonne.secondaire && 'hidden lg:table-cell',
                    )}
                  >
                    {colonne.rendu(ligne)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {nbPages > 1 && (
        <nav
          aria-label="Pagination du tableau"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-3 py-2.5"
        >
          <p className="text-xs text-text-dim tabular">
            {pageCourante * parPage + 1}–
            {Math.min((pageCourante + 1) * parPage, lignesTriees.length)} sur{' '}
            {lignesTriees.length}
          </p>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={pageCourante === 0}
              className="h-9 cursor-pointer rounded-md px-3 text-sm text-text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-text disabled:cursor-not-allowed disabled:opacity-40"
            >
              Précédent
            </button>
            <span className="px-2 text-xs text-text-dim tabular">
              {pageCourante + 1} / {nbPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(nbPages - 1, p + 1))}
              disabled={pageCourante >= nbPages - 1}
              className="h-9 cursor-pointer rounded-md px-3 text-sm text-text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-text disabled:cursor-not-allowed disabled:opacity-40"
            >
              Suivant
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
