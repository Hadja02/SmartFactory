import { Suspense, lazy } from 'react';
import {
  Navigate,
  Route,
  BrowserRouter as Routeur,
  Routes,
  useLocation,
} from 'react-router-dom';
import { AppShell } from '@/components/layout/AppShell';
import { FileNotifications, Squelette } from '@/components/ui';
import { useStore } from '@/store/useStore';
import { accesAutorise } from '@/config/navigation';
import Connexion from '@/pages/Connexion';

/* Chaque écran est chargé à la demande : le premier rendu n'embarque ni
   les graphiques ni les écrans réservés aux autres rôles. */
const TableauDeBord = lazy(() => import('@/pages/TableauDeBord'));
const MonEspace = lazy(() => import('@/pages/MonEspace'));
const JournalAcces = lazy(() => import('@/pages/JournalAcces'));
const Zones = lazy(() => import('@/pages/Zones'));
const Presence = lazy(() => import('@/pages/Presence'));
const Employes = lazy(() => import('@/pages/Employes'));
const Cartes = lazy(() => import('@/pages/Cartes'));
const Transactions = lazy(() => import('@/pages/Transactions'));
const Alertes = lazy(() => import('@/pages/Alertes'));
const Audit = lazy(() => import('@/pages/Audit'));
const Securite = lazy(() => import('@/pages/Securite'));
const Terminal = lazy(() => import('@/pages/Terminal'));

function AttenteEcran() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Chargement de l’écran">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Squelette key={i} className="h-28" />
        ))}
      </div>
      <Squelette className="h-80" />
    </div>
  );
}

/** Redirige vers la connexion si la session est absente ou le rôle insuffisant. */
function RouteProtegee({ children }: { children: React.ReactNode }) {
  const session = useStore((etat) => etat.session);
  const emplacement = useLocation();

  if (!session) {
    return <Navigate to="/connexion" replace state={{ depuis: emplacement.pathname }} />;
  }
  if (!accesAutorise(emplacement.pathname, session.role)) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  return (
    <Routeur>
      <Routes>
        <Route path="/connexion" element={<Connexion />} />

        <Route
          element={
            <RouteProtegee>
              <AppShell />
            </RouteProtegee>
          }
        >
          <Route
            path="/"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <TableauDeBord />
              </Suspense>
            }
          />
          <Route
            path="/mon-espace"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <MonEspace />
              </Suspense>
            }
          />
          <Route
            path="/acces"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <JournalAcces />
              </Suspense>
            }
          />
          <Route
            path="/zones"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Zones />
              </Suspense>
            }
          />
          <Route
            path="/presence"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Presence />
              </Suspense>
            }
          />
          <Route
            path="/employes"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Employes />
              </Suspense>
            }
          />
          <Route
            path="/cartes"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Cartes />
              </Suspense>
            }
          />
          <Route
            path="/transactions"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Transactions />
              </Suspense>
            }
          />
          <Route
            path="/alertes"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Alertes />
              </Suspense>
            }
          />
          <Route
            path="/audit"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Audit />
              </Suspense>
            }
          />
          <Route
            path="/securite"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Securite />
              </Suspense>
            }
          />
          <Route
            path="/terminal"
            element={
              <Suspense fallback={<AttenteEcran />}>
                <Terminal />
              </Suspense>
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      <FileNotifications />
    </Routeur>
  );
}
