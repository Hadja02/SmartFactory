import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, ScanLine, ShieldCheck } from 'lucide-react';
import { Bouton, Champ, Etiquette, Saisie, cx } from '@/components/ui';
import { useStore } from '@/store/useStore';
import { useApi } from '@/store/useApi';
import { ErreurApi, ErreurReseau, messageErreur } from '@/lib/api';
import { ROLE_LABELS, type Role } from '@/types';
import { initiales } from '@/lib/format';
import { donneesInitiales } from '@/data/seed';
import { hydraterDepuisApi } from '@/lib/hydraterDepuisApi';

const ARGUMENTS_ROLE: Record<Role, string> = {
  EMPLOYE: 'Consulte sa carte, son solde et ses pointages',
  SUPERVISEUR: 'Pilote les accès, la présence et la monétique',
  ADMIN_SECURITE: 'Traite les alertes IA et contrôle la piste d’audit',
};

export default function Connexion() {
  const session = useStore((etat) => etat.session);
  const connexion = useStore((etat) => etat.connexion);
  const ouvrirSessionDistante = useStore((etat) => etat.ouvrirSessionDistante);
  const chargerDonneesDemo = useStore((etat) => etat.chargerDonneesDemo);
  const pousserToast = useStore((etat) => etat.pousserToast);

  const connecterApi = useApi((etat) => etat.connecter);
  const verifierSante = useApi((etat) => etat.verifierSante);
  const sante = useApi((etat) => etat.sante);
  const utilisateurApi = useApi((etat) => etat.utilisateur);

  const navigate = useNavigate();
  const emplacement = useLocation();

  // Le garde de route dépose l'écran demandé avant la redirection : le
  // rejoindre après authentification évite de renvoyer systématiquement
  // sur le tableau de bord quelqu'un qui visait une autre page.
  const destination = (emplacement.state as { depuis?: string } | null)?.depuis ?? '/';

  const [matricule, setMatricule] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [motDePasseVisible, setMotDePasseVisible] = useState(false);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<{ matricule?: string; motDePasse?: string }>({});

  // Sonder l'API dès l'affichage : savoir avant de saisir si le serveur
  // répond évite d'imputer à un mot de passe ce qui tient à un backend
  // éteint.
  useEffect(() => {
    void verifierSante();
  }, [verifierSante]);

  // Le jeton survit à un rechargement de page, pas l'état applicatif :
  // sans cette reprise, un simple F5 renverrait ici alors que la session
  // serveur court toujours, et forcerait une nouvelle saisie pour rien.
  useEffect(() => {
    if (utilisateurApi && !session) {
      ouvrirSessionDistante({
        employeId: String(utilisateurApi.idEmploye),
        nom: utilisateurApi.matricule,
        role: utilisateurApi.role,
      });
      void hydraterDepuisApi();
    }
  }, [utilisateurApi, session, ouvrirSessionDistante]);

  if (session) return <Navigate to={destination} replace />;

  // Un profil par rôle pour entrer directement dans la démonstration. Lu
  // depuis donneesInitiales (pas le store, vide par défaut) : ces boutons
  // doivent s'afficher avant que la moindre donnée démo soit chargée.
  const profilsDemo = (['ADMIN_SECURITE', 'SUPERVISEUR', 'EMPLOYE'] as Role[])
    .map((role) => donneesInitiales.employes.find((e) => e.role === role && e.statut === 'ACTIF'))
    .filter((e): e is NonNullable<typeof e> => Boolean(e));

  function entrerEnLocal(employeId: string) {
    chargerDonneesDemo();
    connexion(employeId);
    const employe = donneesInitiales.employes.find((e) => e.id === employeId);
    pousserToast(
      'info',
      `Bienvenue, ${employe?.prenom ?? ''}`,
      `Démonstration locale — profil ${ROLE_LABELS[employe?.role ?? 'EMPLOYE']}, aucune donnée serveur.`,
    );
    navigate(destination, { replace: true });
  }

  /**
   * Authentification réelle : `POST /auth/login` échange le couple
   * matricule/mot de passe contre un JWT d'une heure. Le nom du porteur
   * n'est pas restitué — l'API n'expose pas de route d'identité — donc
   * la session s'affiche sous le matricule saisi.
   */
  async function soumettre(evenement: FormEvent) {
    evenement.preventDefault();

    const erreurs: typeof erreur = {};
    if (!matricule.trim()) erreurs.matricule = 'Saisissez votre matricule.';
    if (!motDePasse) erreurs.motDePasse = 'Saisissez votre mot de passe.';

    setErreur(erreurs);
    if (Object.keys(erreurs).length > 0) return;

    setEnCours(true);
    try {
      const utilisateur = await connecterApi(matricule.trim(), motDePasse);

      ouvrirSessionDistante({
        employeId: String(utilisateur.idEmploye),
        nom: utilisateur.matricule,
        role: utilisateur.role,
      });
      void hydraterDepuisApi();

      pousserToast(
        'succes',
        `Bienvenue, ${utilisateur.matricule}`,
        `Session API ouverte — profil ${ROLE_LABELS[utilisateur.role]}.`,
      );
      navigate(destination, { replace: true });
    } catch (cause) {
      if (cause instanceof ErreurReseau) {
        setErreur({
          matricule:
            'API injoignable. Démarrez le backend sur le port 8000, ou entrez par un profil de démonstration ci-dessous.',
        });
      } else if (cause instanceof ErreurApi && cause.statut === 423) {
        // Cinq échecs verrouillent le compte quinze minutes : le message
        // du serveur porte l'heure de déverrouillage, autant le montrer.
        setErreur({ matricule: cause.message });
      } else if (cause instanceof ErreurApi && cause.estNonAuthentifie) {
        setErreur({ motDePasse: 'Matricule ou mot de passe incorrect.' });
      } else {
        setErreur({ motDePasse: messageErreur(cause) });
      }
    } finally {
      setEnCours(false);
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      {/* Colonne de présentation — masquée sur petit écran */}
      <section className="relative hidden flex-col justify-between overflow-hidden border-r border-border bg-surface p-10 lg:flex">
        <div aria-hidden="true" className="absolute inset-0 bg-grid opacity-60" />
        <div
          aria-hidden="true"
          className="absolute -left-24 top-1/4 size-96 rounded-full bg-accent/8 blur-3xl"
        />

        <div className="relative flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl border border-accent/30 bg-accent-soft">
            <ScanLine className="size-6 text-accent" aria-hidden="true" />
          </span>
          <div>
            <p className="font-semibold tracking-tight text-text">Smart Factory</p>
            <p className="text-xs text-text-dim">Console de supervision industrielle</p>
          </div>
        </div>

        <div className="relative max-w-lg">
          <h1 className="text-3xl font-semibold tracking-tight text-text">
            Carte employé intelligente, monétique et détection de fraude par IA
          </h1>
          <p className="mt-4 leading-relaxed text-text-muted">
            Une seule carte RFID/NFC pour identifier le porteur, ouvrir les zones
            auxquelles il a droit et régler ses achats internes — sous la
            surveillance permanente d’un moteur d’analyse comportementale et
            d’une piste d’audit scellée cryptographiquement.
          </p>

          <ul className="mt-8 flex flex-col gap-3">
            {[
              ['Contrôle d’accès', 'Quatre niveaux de sécurité, droits par service et par zone'],
              ['Porte-monnaie électronique', 'Paiements cantine, boutique et distributeurs'],
              ['Détection d’anomalies', 'Score explicable sur chaque badgeage et chaque paiement'],
              ['Audit intègre', 'Chaînage HMAC-SHA256 : toute altération est détectable'],
            ].map(([titre, detail]) => (
              <li key={titre} className="flex items-start gap-3">
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
                <span className="text-sm">
                  <span className="font-medium text-text">{titre}</span>
                  <span className="text-text-dim"> — {detail}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-text-dim">
          Programme M1-SSI — Projet personnel · ESP-UCAD · Année universitaire 2025–2026
        </p>
      </section>

      {/* Colonne d'authentification */}
      <section className="flex items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="grid size-10 place-items-center rounded-xl border border-accent/30 bg-accent-soft">
              <ScanLine className="size-5 text-accent" aria-hidden="true" />
            </span>
            <div>
              <p className="font-semibold tracking-tight text-text">Smart Factory</p>
              <p className="text-xs text-text-dim">Console de supervision</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold tracking-tight text-text">Connexion</h2>
            <Etiquette
              ton={
                sante === 'disponible'
                  ? 'succes'
                  : sante === 'indisponible'
                    ? 'danger'
                    : 'neutre'
              }
              pastille
            >
              {sante === 'disponible'
                ? 'API disponible'
                : sante === 'indisponible'
                  ? 'API injoignable'
                  : 'Vérification de l’API'}
            </Etiquette>
          </div>
          <p className="mt-1 text-sm text-text-dim">
            Authentifiez-vous auprès du serveur pour accéder aux données réelles.
          </p>

          <form onSubmit={soumettre} noValidate className="mt-6 flex flex-col gap-4">
            <Champ
              label="Matricule"
              obligatoire
              erreur={erreur.matricule}
              aide="Matricule du compte enregistré en base, au format EMP001."
            >
              {(proprietes) => (
                <Saisie
                  {...proprietes}
                  type="text"
                  inputMode="text"
                  autoComplete="username"
                  autoCapitalize="characters"
                  placeholder="EMP001"
                  value={matricule}
                  onChange={(e) => setMatricule(e.target.value)}
                />
              )}
            </Champ>

            <Champ label="Mot de passe" obligatoire erreur={erreur.motDePasse}>
              {(proprietes) => (
                <div className="relative">
                  <Saisie
                    {...proprietes}
                    type={motDePasseVisible ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="••••••••"
                    className="pr-12"
                    value={motDePasse}
                    onChange={(e) => setMotDePasse(e.target.value)}
                  />
                  <button
                    type="button"
                    onClick={() => setMotDePasseVisible((v) => !v)}
                    aria-label={
                      motDePasseVisible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'
                    }
                    className="absolute right-1 top-1/2 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-md text-text-dim transition-colors duration-150 hover:text-text"
                  >
                    {motDePasseVisible ? (
                      <EyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <Eye className="size-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              )}
            </Champ>

            <Bouton
              type="submit"
              variante="primaire"
              className="mt-1 w-full"
              chargement={enCours}
            >
              Se connecter
            </Bouton>
          </form>

          <div className="my-7 flex items-center gap-3">
            <span className="h-px flex-1 bg-border" />
            <span className="text-xs text-text-dim">Ou explorer sans serveur</span>
            <span className="h-px flex-1 bg-border" />
          </div>

          <ul className="flex flex-col gap-2">
            {profilsDemo.map((employe) => (
              <li key={employe.id}>
                <button
                  type="button"
                  onClick={() => entrerEnLocal(employe.id)}
                  className={cx(
                    'flex w-full cursor-pointer items-center gap-3 rounded-lg border border-border bg-surface p-3 text-left',
                    'transition-colors duration-150 hover:border-border-strong hover:bg-surface-2',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="grid size-9 shrink-0 place-items-center rounded-full bg-surface-3 text-sm font-medium text-text-muted"
                  >
                    {initiales(employe.prenom, employe.nom)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-text">
                      {employe.prenom} {employe.nom}
                    </span>
                    <span className="block truncate text-xs text-text-dim">
                      {ARGUMENTS_ROLE[employe.role]}
                    </span>
                  </span>
                  <Etiquette
                    ton={
                      employe.role === 'ADMIN_SECURITE'
                        ? 'danger'
                        : employe.role === 'SUPERVISEUR'
                          ? 'info'
                          : 'neutre'
                    }
                  >
                    {ROLE_LABELS[employe.role]}
                  </Etiquette>
                </button>
              </li>
            ))}
          </ul>

          <p className="mt-6 text-center text-xs leading-relaxed text-text-dim">
            Ces trois profils ouvrent la maquette sur son jeu de données local,
            sans authentification ni appel réseau. Les écrans branchés sur le
            serveur y restent inactifs.
          </p>
        </div>
      </section>
    </div>
  );
}
