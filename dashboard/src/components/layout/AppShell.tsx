import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  CreditCard,
  DoorOpen,
  FileLock2,
  IdCard,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Map,
  Menu,
  Receipt,
  ScanLine,
  ShieldAlert,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react';
import { navigation, destinations } from '@/config/navigation';
import { useStore } from '@/store/useStore';
import { useApi } from '@/store/useApi';
import { ROLE_LABELS } from '@/types';
import { Avatar, Etiquette, cx } from '@/components/ui';
import { formaterHeurePrecise, initiales } from '@/lib/format';

const ICONES: Record<string, LucideIcon> = {
  LayoutDashboard,
  IdCard,
  DoorOpen,
  Map,
  CalendarClock,
  Users,
  CreditCard,
  Receipt,
  ShieldAlert,
  FileLock2,
  KeyRound,
  ScanLine,
};

/* ------------------------------------------------------------------ */
/* Identité visuelle                                                    */
/* ------------------------------------------------------------------ */

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-lg border border-accent/30 bg-accent-soft"
      >
        <ScanLine className="size-5 text-accent" strokeWidth={2} />
      </span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold tracking-tight text-text">
          Smart Factory
        </span>
        <span className="block truncate text-[0.6875rem] text-text-dim">
          Console de supervision
        </span>
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Barre latérale                                                       */
/* ------------------------------------------------------------------ */

function ContenuNavigation({ onNaviguer }: { onNaviguer?: () => void }) {
  const session = useStore((etat) => etat.session);
  const alertesNouvelles = useStore(
    (etat) => etat.alertes.filter((a) => a.statut === 'NOUVELLE').length,
  );
  if (!session) return null;

  return (
    <nav aria-label="Navigation principale" className="flex flex-col gap-5 py-4">
      {navigation.map((groupe) => {
        const visibles = groupe.destinations.filter((d) =>
          d.roles.includes(session.role),
        );
        if (visibles.length === 0) return null;

        return (
          <div key={groupe.titre}>
            <h2 className="px-3 pb-1.5 text-[0.6875rem] font-semibold tracking-wider text-text-dim uppercase">
              {groupe.titre}
            </h2>
            <ul className="flex flex-col gap-0.5">
              {visibles.map((destination) => {
                const Icone = ICONES[destination.icone] ?? LayoutDashboard;
                const badge =
                  destination.chemin === '/alertes' && alertesNouvelles > 0
                    ? alertesNouvelles
                    : null;

                return (
                  <li key={destination.chemin}>
                    <NavLink
                      to={destination.chemin}
                      end={destination.chemin === '/'}
                      onClick={onNaviguer}
                      title={destination.description}
                      className={({ isActive }) =>
                        cx(
                          'flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors duration-150',
                          isActive
                            ? 'bg-accent-soft font-medium text-accent'
                            : 'text-text-muted hover:bg-surface-2 hover:text-text',
                        )
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <Icone
                            aria-hidden="true"
                            className="size-[18px] shrink-0"
                            strokeWidth={isActive ? 2.2 : 1.8}
                          />
                          <span className="min-w-0 flex-1 truncate">
                            {destination.libelle}
                          </span>
                          {badge && (
                            <span className="shrink-0 rounded-full bg-danger-strong px-1.5 py-0.5 text-[0.6875rem] font-semibold tabular text-white">
                              {badge}
                              <span className="sr-only"> alertes non traitées</span>
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

/* ------------------------------------------------------------------ */
/* Horloge du poste                                                     */
/* ------------------------------------------------------------------ */

function Horloge() {
  const [maintenant, setMaintenant] = useState(() => new Date().toISOString());

  useEffect(() => {
    const minuteur = setInterval(() => setMaintenant(new Date().toISOString()), 1000);
    return () => clearInterval(minuteur);
  }, []);

  return (
    <span className="hidden items-center gap-2 text-xs text-text-dim md:inline-flex">
      <span aria-hidden="true" className="size-1.5 rounded-full bg-success animate-pulse-dot" />
      <span className="font-mono tabular">{formaterHeurePrecise(maintenant)}</span>
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Témoin de disponibilité de l'API                                     */
/* ------------------------------------------------------------------ */

/**
 * Sépare un libellé de session en deux termes.
 *
 * Une session locale porte « Prénom Nom », une session ouverte par l'API
 * porte le seul matricule : le second terme peut donc manquer.
 */
function decouperNom(nom: string): [string, string] {
  const [premier = '', second = ''] = nom.trim().split(/\s+/);
  return [premier, second];
}

const PERIODE_SONDE = 30_000;

/**
 * Interroge `GET /sante` à intervalle régulier et affiche le résultat.
 *
 * Le backend y exécute un `SELECT 1` : le vert atteste que la base
 * répond, pas seulement que le processus web est levé. Sonder en continu
 * plutôt qu'au chargement évite qu'un écran affiche des données réelles
 * alors que le serveur est tombé entre-temps.
 */
function TemoinApi() {
  const sante = useApi((etat) => etat.sante);
  const connecte = useApi((etat) => etat.jeton !== null);
  const verifierSante = useApi((etat) => etat.verifierSante);

  useEffect(() => {
    void verifierSante();
    const minuteur = setInterval(() => void verifierSante(), PERIODE_SONDE);
    return () => clearInterval(minuteur);
  }, [verifierSante]);

  const ton =
    sante === 'indisponible' ? 'danger' : connecte && sante === 'disponible' ? 'succes' : 'neutre';

  const libelle =
    sante === 'indisponible'
      ? 'API hors ligne'
      : connecte
        ? 'Session API'
        : 'Données locales';

  return (
    <Etiquette ton={ton} pastille className="hidden sm:inline-flex">
      {libelle}
    </Etiquette>
  );
}

/* ------------------------------------------------------------------ */
/* Shell                                                                */
/* ------------------------------------------------------------------ */

export function AppShell() {
  const session = useStore((etat) => etat.session);
  const deconnexion = useStore((etat) => etat.deconnexion);
  const deconnecterApi = useApi((etat) => etat.deconnecter);
  const expireLe = useApi((etat) => etat.utilisateur?.expireLe ?? null);
  const navigate = useNavigate();
  const emplacement = useLocation();
  const [menuOuvert, setMenuOuvert] = useState(false);
  const contenu = useRef<HTMLElement>(null);

  const destination = destinations.find((d) => d.chemin === emplacement.pathname);

  // Le focus rejoint le contenu principal à chaque changement de page :
  // sans cela, un lecteur d'écran resterait sur le lien de navigation.
  useEffect(() => {
    contenu.current?.focus();
    setMenuOuvert(false);
  }, [emplacement.pathname]);

  // Fermeture du tiroir mobile à la touche Échap.
  useEffect(() => {
    if (!menuOuvert) return;
    function surTouche(evenement: KeyboardEvent) {
      if (evenement.key === 'Escape') setMenuOuvert(false);
    }
    document.addEventListener('keydown', surTouche);
    return () => document.removeEventListener('keydown', surTouche);
  }, [menuOuvert]);

  // Le JWT vaut une heure. Attendre le premier 401 pour s'en apercevoir
  // laisserait l'utilisateur devant des écrans qui se vident un à un ;
  // mieux vaut fermer la session à l'échéance et le renvoyer au portail.
  useEffect(() => {
    if (expireLe === null) return;
    const delai = expireLe - Date.now();
    if (delai <= 0) {
      deconnexion();
      deconnecterApi();
      navigate('/connexion', { replace: true });
      return;
    }
    const minuteur = setTimeout(() => {
      deconnexion();
      deconnecterApi();
      navigate('/connexion', { replace: true });
    }, delai);
    return () => clearTimeout(minuteur);
  }, [expireLe, deconnexion, deconnecterApi, navigate]);

  if (!session) return null;

  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#contenu-principal"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-200 focus:rounded-lg focus:bg-accent-strong focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Aller au contenu principal
      </a>

      {/* Barre latérale — écrans larges */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col overflow-y-auto border-r border-border bg-surface px-3 lg:flex">
        <div className="sticky top-0 z-10 bg-surface py-4">
          <Logo />
        </div>
        <ContenuNavigation />
      </aside>

      {/* Tiroir de navigation — écrans étroits */}
      {menuOuvert && (
        <div className="fixed inset-0 z-100 lg:hidden">
          <div
            className="absolute inset-0 bg-black/65 backdrop-blur-sm animate-fade-in"
            onClick={() => setMenuOuvert(false)}
            aria-hidden="true"
          />
          <div className="relative flex h-full w-72 max-w-[85vw] flex-col overflow-y-auto border-r border-border-strong bg-surface px-3 shadow-overlay animate-slide-in">
            <div className="flex items-center justify-between py-4">
              <Logo />
              <button
                type="button"
                onClick={() => setMenuOuvert(false)}
                aria-label="Fermer le menu"
                className="grid size-11 cursor-pointer place-items-center rounded-lg text-text-dim transition-colors duration-150 hover:bg-surface-2 hover:text-text"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            <ContenuNavigation onNaviguer={() => setMenuOuvert(false)} />
          </div>
        </div>
      )}

      <div className="lg:pl-64">
        {/* Barre supérieure */}
        <header className="sticky top-0 z-30 border-b border-border bg-bg/85 backdrop-blur-md">
          <div className="flex h-16 items-center gap-3 px-4 sm:px-6">
            <button
              type="button"
              onClick={() => setMenuOuvert(true)}
              aria-label="Ouvrir le menu de navigation"
              aria-expanded={menuOuvert}
              className="grid size-11 shrink-0 cursor-pointer place-items-center rounded-lg text-text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-text lg:hidden"
            >
              <Menu className="size-5" aria-hidden="true" />
            </button>

            <div className="min-w-0 flex-1">
              <h1 className="truncate text-base font-semibold text-text">
                {destination?.libelle ?? 'Smart Factory'}
              </h1>
              {destination && (
                <p className="hidden truncate text-xs text-text-dim sm:block">
                  {destination.description}
                </p>
              )}
            </div>

            <TemoinApi />
            <Horloge />

            <div className="flex shrink-0 items-center gap-2 border-l border-border pl-3">
              <div className="hidden text-right sm:block">
                <p className="max-w-40 truncate text-sm font-medium text-text">
                  {session.nom}
                </p>
                <Etiquette
                  ton={
                    session.role === 'ADMIN_SECURITE'
                      ? 'danger'
                      : session.role === 'SUPERVISEUR'
                        ? 'info'
                        : 'neutre'
                  }
                  className="mt-0.5"
                >
                  {ROLE_LABELS[session.role]}
                </Etiquette>
              </div>
              <Avatar initiales={initiales(...decouperNom(session.nom))} />
              <button
                type="button"
                onClick={() => {
                  deconnexion();
                  deconnecterApi();
                  navigate('/connexion');
                }}
                aria-label="Se déconnecter"
                title="Se déconnecter"
                className="grid size-11 cursor-pointer place-items-center rounded-lg text-text-dim transition-colors duration-150 hover:bg-danger-soft hover:text-danger"
              >
                <LogOut className="size-[18px]" aria-hidden="true" />
              </button>
            </div>
          </div>
        </header>

        <main
          id="contenu-principal"
          ref={contenu}
          tabIndex={-1}
          className="px-4 py-5 focus:outline-none sm:px-6 sm:py-6"
        >
          <div className="mx-auto max-w-[100rem]">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
