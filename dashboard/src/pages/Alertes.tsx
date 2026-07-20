/**
 * File de traitement des anomalies détectées par le moteur IA.
 *
 * Écran principal de l'administrateur sécurité. Le document de conception
 * exige qu'il puisse « consulter le détail complet de l'alerte » : le
 * tiroir latéral restitue donc l'intégralité du raisonnement du moteur —
 * score, facteurs ayant pesé, événement source, contexte de l'employé et
 * de la zone — avant de permettre le classement de l'alerte.
 */

import { useMemo, useState, type ReactNode } from 'react';
import {
  Ban,
  BadgeCheck,
  BrainCircuit,
  Clock,
  DoorOpen,
  Inbox,
  ListChecks,
  MapPin,
  Percent,
  Receipt,
  Timer,
  TriangleAlert,
  User,
} from 'lucide-react';
import {
  Avatar,
  Bouton,
  Champ,
  Confirmation,
  Etiquette,
  Indicateur,
  JaugeScore,
  LigneDefinition,
  Liste,
  Mono,
  NiveauZone,
  Onglets,
  Panneau,
  Recherche,
  Tableau,
  Tiroir,
  ZoneTexte,
  type Colonne,
  type TonEtiquette,
} from '@/components/ui';
import {
  EtatRequete,
  SourceDonnees,
} from '@/components/ui';
import { useStore } from '@/store/useStore';
import { useApi } from '@/store/useApi';
import { useRequete } from '@/lib/useRequete';
import {
  alertes as alertesApi,
  messageErreur,
  versAlerte,
  type StatutAlerteApi,
  type StatutAlerteModifiableApi,
} from '@/lib/api';
import { SEUIL_ANOMALIE } from '@/lib/ai';
import {
  formaterDateHeure,
  formaterMontant,
  formaterRelatif,
  initiales,
} from '@/lib/format';
import {
  MOTIFS_REFUS,
  MOTIFS_REFUS_TRANSACTION,
  NIVEAUX_SECURITE,
  POINTS_VENTE,
  TYPES_ALERTE,
} from '@/types';
import type {
  AlerteIA,
  Gravite,
  StatutAlerte,
  StatutCarte,
  StatutEmploye,
  TypeAlerte,
} from '@/types';

/* ------------------------------------------------------------------ */
/* Correspondances d'affichage                                          */
/* ------------------------------------------------------------------ */

/** Rang numérique de la gravité : sert au tri décroissant du tableau. */
const RANG_GRAVITE: Record<Gravite, number> = {
  FAIBLE: 1,
  MOYENNE: 2,
  ELEVEE: 3,
  CRITIQUE: 4,
};

const LIBELLES_GRAVITE: Record<Gravite, string> = {
  FAIBLE: 'Faible',
  MOYENNE: 'Moyenne',
  ELEVEE: 'Élevée',
  CRITIQUE: 'Critique',
};

const TONS_GRAVITE: Record<Gravite, TonEtiquette> = {
  CRITIQUE: 'danger',
  ELEVEE: 'danger',
  MOYENNE: 'attention',
  FAIBLE: 'neutre',
};

const LIBELLES_STATUT: Record<StatutAlerte, string> = {
  NOUVELLE: 'Nouvelle',
  EN_COURS: 'En cours',
  RESOLUE: 'Résolue',
  FAUX_POSITIF: 'Faux positif',
};

const TONS_STATUT: Record<StatutAlerte, TonEtiquette> = {
  NOUVELLE: 'danger',
  EN_COURS: 'attention',
  RESOLUE: 'succes',
  FAUX_POSITIF: 'neutre',
};

const LIBELLES_STATUT_CARTE: Record<StatutCarte, string> = {
  ACTIVE: 'Active',
  SUSPENDUE: 'Suspendue',
  REVOQUEE: 'Révoquée',
  PERDUE: 'Perdue',
};

const TONS_STATUT_CARTE: Record<StatutCarte, TonEtiquette> = {
  ACTIVE: 'succes',
  SUSPENDUE: 'attention',
  REVOQUEE: 'danger',
  PERDUE: 'danger',
};

const LIBELLES_STATUT_EMPLOYE: Record<StatutEmploye, string> = {
  ACTIF: 'Actif',
  SUSPENDU: 'Suspendu',
  SORTI: 'Sorti des effectifs',
};

const GRAVITES: Gravite[] = ['CRITIQUE', 'ELEVEE', 'MOYENNE', 'FAIBLE'];

/** Classements que l'administrateur peut appliquer depuis le formulaire. */
const STATUTS_TRAITEMENT: StatutAlerte[] = ['EN_COURS', 'RESOLUE', 'FAUX_POSITIF'];

/** Longueur minimale du commentaire de traitement. */
const LONGUEUR_MIN_COMMENTAIRE = 10;

type CleOnglet = StatutAlerte | 'TOUTES';

/* ------------------------------------------------------------------ */
/* Bloc de section du tiroir                                            */
/* ------------------------------------------------------------------ */

function Section({
  titre,
  icone,
  children,
}: {
  titre: string;
  icone: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-border bg-surface-2/40 p-3.5">
      <h3 className="mb-2.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-text-muted uppercase">
        <span className="text-text-dim">{icone}</span>
        {titre}
      </h3>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* File d'alertes servie par l'API                                      */
/* ------------------------------------------------------------------ */

/**
 * Transitions proposées selon l'état courant de l'alerte.
 *
 * Le tableau affichait les trois actions sur chaque ligne, dont
 * certaines grisées — trois boutons pleine taille par ligne, qui
 * pesaient visuellement plus lourd que la donnée qu'ils accompagnaient.
 * Ne proposer que les transitions qui ont un sens ramène la colonne à
 * deux boutons au plus, souvent aucun : un bouton désactivé n'apprend
 * rien qu'une étiquette de statut ne dise déjà.
 */
const TRANSITIONS: Record<
  StatutAlerteApi,
  Array<{ cle: StatutAlerteModifiableApi; libelle: string }>
> = {
  nouvelle: [
    { cle: 'en_cours', libelle: 'Prendre en charge' },
    { cle: 'faux_positif', libelle: 'Faux positif' },
  ],
  en_cours: [
    { cle: 'traitee', libelle: 'Clore' },
    { cle: 'faux_positif', libelle: 'Faux positif' },
  ],
  // Une alerte classée l'est : la rouvrir n'est pas un geste de triage
  // courant, et le serveur accepte de toute façon un nouveau PATCH si
  // l'administrateur doit revenir dessus.
  traitee: [],
  faux_positif: [],
};

/**
 * Alertes enregistrées en base, distinctes de celles du moteur local.
 *
 * Le backend stocke la table `alerteia` mais n'a pas encore de scoring :
 * ce qui s'affiche ici vient d'un enregistrement réel, pas d'une analyse
 * rejouée dans le navigateur. Les deux files coexistent donc au lieu de
 * se fondre — les confondre reviendrait à prêter au serveur des verdicts
 * qu'il n'a jamais produits.
 *
 * `PATCH /alertes/{id}` n'accepte que trois statuts : « nouvelle » est
 * l'état initial, on n'y revient pas.
 */
function AlertesDistantes() {
  const role = useApi((etat) => etat.utilisateur?.role ?? 'EMPLOYE');
  const pousserToast = useStore((etat) => etat.pousserToast);
  const [enCours, setEnCours] = useState<number | null>(null);

  const requete = useRequete((signal) => alertesApi.lister(undefined, signal), []);
  const lignes = useMemo(
    () => (requete.donnees ?? []).map((dto) => ({ dto, vue: versAlerte(dto) })),
    [requete.donnees],
  );

  // Seul l'administrateur sécurité peut classer une alerte ; le
  // superviseur y a un accès en lecture. Masquer les actions qu'il ne
  // peut pas mener évite de lui promettre un 403.
  const peutClasser = role === 'ADMIN_SECURITE';

  async function classer(idAlerte: number, statut: StatutAlerteModifiableApi) {
    setEnCours(idAlerte);
    try {
      await alertesApi.traiter(idAlerte, statut);
      pousserToast(
        'succes',
        `Alerte n° ${idAlerte} classée`,
        'Le changement est journalisé côté serveur dans la piste d’audit chaînée.',
      );
      requete.recharger();
    } catch (cause) {
      pousserToast('erreur', 'Classement refusé', messageErreur(cause));
    } finally {
      setEnCours(null);
    }
  }

  type LigneDistante = (typeof lignes)[number];

  const colonnes: Array<Colonne<LigneDistante>> = [
    {
      cle: 'id',
      entete: 'Alerte',
      largeur: '7rem',
      valeurTri: (l) => l.dto.id_alerte,
      rendu: (l) => <Mono className="text-text">n° {l.dto.id_alerte}</Mono>,
    },
    {
      cle: 'type',
      entete: 'Type',
      valeurTri: (l) => l.dto.type_alerte,
      rendu: (l) => (
        <span className="text-text">
          {TYPES_ALERTE[l.vue.type]?.libelle ?? l.dto.type_alerte}
        </span>
      ),
    },
    {
      cle: 'gravite',
      entete: 'Gravité',
      valeurTri: (l) => l.vue.gravite,
      rendu: (l) => (
        <Etiquette ton={TONS_GRAVITE[l.vue.gravite]}>
          {LIBELLES_GRAVITE[l.vue.gravite]}
        </Etiquette>
      ),
    },
    {
      cle: 'score',
      entete: 'Score',
      secondaire: true,
      valeurTri: (l) => l.vue.score,
      rendu: (l) =>
        l.dto.score_anomalie === null ? (
          <span className="text-xs text-text-dim">non scorée</span>
        ) : (
          <JaugeScore score={l.vue.score} />
        ),
    },
    {
      cle: 'statut',
      entete: 'Statut',
      valeurTri: (l) => l.dto.statut,
      rendu: (l) => (
        <Etiquette ton={TONS_STATUT[l.vue.statut]}>{LIBELLES_STATUT[l.vue.statut]}</Etiquette>
      ),
    },
    {
      cle: 'date',
      entete: 'Détectée',
      secondaire: true,
      valeurTri: (l) => l.dto.created_at,
      rendu: (l) => (
        <span className="tabular whitespace-nowrap text-text-muted">
          {formaterDateHeure(l.dto.created_at)}
        </span>
      ),
    },
    {
      cle: 'actions',
      entete: 'Classement',
      aligne: 'droite',
      rendu: (l) => {
        if (!peutClasser) return <span className="text-xs text-text-dim">Lecture seule</span>;

        const transitions = TRANSITIONS[l.dto.statut] ?? [];
        if (transitions.length === 0) {
          return <span className="text-xs text-text-dim">Classée</span>;
        }

        return (
          <div className="flex justify-end gap-1.5">
            {transitions.map((statut, index) => (
              <Bouton
                key={statut.cle}
                taille="sm"
                // La première transition est celle qu'on attend le plus
                // souvent ; la seconde reste disponible sans la concurrencer.
                variante={index === 0 ? 'secondaire' : 'fantome'}
                chargement={enCours === l.dto.id_alerte}
                // Le libellé seul dit « Clore » sans dire de quoi : hors
                // contexte de la ligne, un lecteur d'écran ne saurait pas.
                aria-label={`${statut.libelle} — alerte n° ${l.dto.id_alerte}`}
                onClick={() => void classer(l.dto.id_alerte, statut.cle)}
              >
                {statut.libelle}
              </Bouton>
            ))}
          </div>
        );
      },
    },
  ];

  return (
    <Panneau
      titre="Alertes enregistrées par le serveur"
      soustitre="GET /alertes — table alerteia. Le classement passe par PATCH et alimente la piste d’audit."
      sansPadding
      actions={
        <div className="flex items-center gap-2">
          <SourceDonnees distante detail={`${lignes.length}`} />
          <Bouton taille="sm" variante="fantome" onClick={requete.recharger}>
            Actualiser
          </Bouton>
        </div>
      }
    >
      <EtatRequete
        chargement={requete.chargement}
        erreur={requete.erreur}
        onReessayer={requete.recharger}
      >
        <Tableau
          colonnes={colonnes}
          lignes={lignes}
          cleLigne={(l) => String(l.dto.id_alerte)}
          legende="Alertes enregistrées côté serveur"
          triInitial={{ cle: 'date', sens: 'desc' }}
          videTitre="Aucune alerte en base"
          videMessage="La table alerteia est vide : le moteur de détection du backend n’a encore rien produit."
        />
      </EtatRequete>
    </Panneau>
  );
}

export default function Alertes() {
  const alertes = useStore((etat) => etat.alertes);
  const employes = useStore((etat) => etat.employes);
  const cartes = useStore((etat) => etat.cartes);
  const zones = useStore((etat) => etat.zones);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const transactions = useStore((etat) => etat.transactions);
  const traiterAlerte = useStore((etat) => etat.traiterAlerte);
  const changerStatutCarte = useStore((etat) => etat.changerStatutCarte);
  const pousserToast = useStore((etat) => etat.pousserToast);
  const connecteApi = useApi((etat) => etat.jeton !== null);

  const [onglet, setOnglet] = useState<CleOnglet>('NOUVELLE');
  const [recherche, setRecherche] = useState('');
  const [filtreGravite, setFiltreGravite] = useState<'TOUTES' | Gravite>('TOUTES');
  const [filtreType, setFiltreType] = useState<'TOUS' | TypeAlerte>('TOUS');

  // On mémorise l'identifiant plutôt que l'objet : après traitement, le
  // tiroir affiche ainsi immédiatement l'alerte mise à jour.
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [nouveauStatut, setNouveauStatut] = useState<StatutAlerte>('EN_COURS');
  const [commentaire, setCommentaire] = useState('');
  const [erreurCommentaire, setErreurCommentaire] = useState<string | undefined>(
    undefined,
  );
  const [suspensionOuverte, setSuspensionOuverte] = useState(false);

  /* -- Index de résolution ------------------------------------------- */

  const employesParId = useMemo(
    () => new Map(employes.map((e) => [e.id, e])),
    [employes],
  );
  const zonesParId = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);
  const cartesParUid = useMemo(
    () => new Map(cartes.map((c) => [c.uid, c])),
    [cartes],
  );

  /* -- Indicateurs de la file ---------------------------------------- */

  const stats = useMemo(() => {
    const nouvelles = alertes.filter((a) => a.statut === 'NOUVELLE').length;
    const enCours = alertes.filter((a) => a.statut === 'EN_COURS').length;
    const resolues = alertes.filter((a) => a.statut === 'RESOLUE').length;
    const fauxPositifs = alertes.filter((a) => a.statut === 'FAUX_POSITIF').length;
    const critiques = alertes.filter(
      (a) =>
        a.gravite === 'CRITIQUE' &&
        a.statut !== 'RESOLUE' &&
        a.statut !== 'FAUX_POSITIF',
    ).length;
    // Le taux de faux positifs se mesure sur les seules alertes closes :
    // celles encore ouvertes n'ont pas encore reçu de verdict humain.
    const traitees = resolues + fauxPositifs;

    return {
      nouvelles,
      enCours,
      resolues,
      fauxPositifs,
      critiques,
      traitees,
      tauxFauxPositifs: traitees > 0 ? (fauxPositifs / traitees) * 100 : 0,
    };
  }, [alertes]);

  const onglets: Array<{ cle: CleOnglet; libelle: string; compteur: number }> =
    useMemo(
      () => [
        { cle: 'NOUVELLE', libelle: 'À traiter', compteur: stats.nouvelles },
        { cle: 'EN_COURS', libelle: 'En cours', compteur: stats.enCours },
        { cle: 'RESOLUE', libelle: 'Résolues', compteur: stats.resolues },
        {
          cle: 'FAUX_POSITIF',
          libelle: 'Faux positifs',
          compteur: stats.fauxPositifs,
        },
        { cle: 'TOUTES', libelle: 'Toutes', compteur: alertes.length },
      ],
      [stats, alertes.length],
    );

  /* -- Filtrage ------------------------------------------------------- */

  const lignes = useMemo(() => {
    const terme = recherche.trim().toLowerCase();

    return (
      alertes
        .filter((alerte) => {
          if (onglet !== 'TOUTES' && alerte.statut !== onglet) return false;
          if (filtreGravite !== 'TOUTES' && alerte.gravite !== filtreGravite) {
            return false;
          }
          if (filtreType !== 'TOUS' && alerte.type !== filtreType) return false;
          if (!terme) return true;

          const employe = alerte.employeId
            ? employesParId.get(alerte.employeId)
            : undefined;
          const zone = alerte.zoneId ? zonesParId.get(alerte.zoneId) : undefined;

          return [
            employe ? `${employe.prenom} ${employe.nom} ${employe.matricule}` : '',
            TYPES_ALERTE[alerte.type].libelle,
            zone ? `${zone.code} ${zone.nom} ${zone.batiment}` : '',
            alerte.carteUid ?? '',
          ]
            .join(' ')
            .toLowerCase()
            .includes(terme);
        })
        // Pré-tri par date décroissante : le tri du tableau étant stable, les
        // alertes de même gravité restent classées de la plus récente à la
        // plus ancienne.
        .sort((a, b) => b.horodatage.localeCompare(a.horodatage))
    );
  }, [
    alertes,
    onglet,
    filtreGravite,
    filtreType,
    recherche,
    employesParId,
    zonesParId,
  ]);

  const colonnes: Array<Colonne<AlerteIA>> = useMemo(
    () => [
      {
        cle: 'gravite',
        entete: 'Gravité',
        largeur: '7.5rem',
        valeurTri: (alerte) => RANG_GRAVITE[alerte.gravite],
        rendu: (alerte) => (
          <Etiquette ton={TONS_GRAVITE[alerte.gravite]} pastille>
            {LIBELLES_GRAVITE[alerte.gravite]}
          </Etiquette>
        ),
      },
      {
        cle: 'type',
        entete: 'Type d’alerte',
        rendu: (alerte) => (
          <div className="min-w-0 max-w-xs">
            <p className="font-medium text-text">
              {TYPES_ALERTE[alerte.type].libelle}
            </p>
            <p
              className="truncate text-xs text-text-dim"
              title={TYPES_ALERTE[alerte.type].description}
            >
              {TYPES_ALERTE[alerte.type].description}
            </p>
          </div>
        ),
      },
      {
        cle: 'employe',
        entete: 'Employé concerné',
        rendu: (alerte) => {
          const employe = alerte.employeId
            ? employesParId.get(alerte.employeId)
            : undefined;
          if (!employe) {
            return <span className="text-text-dim">Porteur inconnu</span>;
          }
          return (
            <div className="flex items-center gap-2">
              <Avatar initiales={initiales(employe.prenom, employe.nom)} taille="sm" />
              <div className="min-w-0">
                <p className="truncate text-text">
                  {employe.prenom} {employe.nom}
                </p>
                <p className="truncate text-xs text-text-dim">{employe.service}</p>
              </div>
            </div>
          );
        },
      },
      {
        cle: 'zone',
        entete: 'Zone',
        secondaire: true,
        rendu: (alerte) => {
          const zone = alerte.zoneId ? zonesParId.get(alerte.zoneId) : undefined;
          return zone ? (
            <span className="text-text-muted">{zone.nom}</span>
          ) : (
            <span className="text-text-dim">Hors zone</span>
          );
        },
      },
      {
        cle: 'horodatage',
        entete: 'Horodatage',
        largeur: '10.5rem',
        valeurTri: (alerte) => new Date(alerte.horodatage).getTime(),
        rendu: (alerte) => (
          <div>
            <p className="tabular text-text-muted">
              {formaterDateHeure(alerte.horodatage)}
            </p>
            <p className="text-xs text-text-dim">
              {formaterRelatif(alerte.horodatage)}
            </p>
          </div>
        ),
      },
      {
        cle: 'score',
        entete: 'Score IA',
        largeur: '8.5rem',
        valeurTri: (alerte) => alerte.score,
        rendu: (alerte) => <JaugeScore score={alerte.score} />,
      },
      {
        cle: 'statut',
        entete: 'Statut',
        largeur: '8rem',
        rendu: (alerte) => (
          <Etiquette ton={TONS_STATUT[alerte.statut]}>
            {LIBELLES_STATUT[alerte.statut]}
          </Etiquette>
        ),
      },
    ],
    [employesParId, zonesParId],
  );

  /* -- Détail de l'alerte sélectionnée -------------------------------- */

  const selection = useMemo(
    () => alertes.find((a) => a.id === selectionId) ?? null,
    [alertes, selectionId],
  );

  const employeAlerte = selection?.employeId
    ? (employesParId.get(selection.employeId) ?? null)
    : null;
  const zoneAlerte = selection?.zoneId
    ? (zonesParId.get(selection.zoneId) ?? null)
    : null;
  const carteAlerte = selection?.carteUid
    ? (cartesParUid.get(selection.carteUid) ?? null)
    : null;

  /** Événement à l'origine de l'alerte : badgeage ou paiement. */
  const evenement = useMemo(() => {
    if (!selection?.evenementId) return null;
    const acces = accesJournal.find((a) => a.id === selection.evenementId);
    if (acces) return { genre: 'ACCES' as const, acces };
    const transaction = transactions.find((t) => t.id === selection.evenementId);
    if (transaction) return { genre: 'TRANSACTION' as const, transaction };
    return null;
  }, [selection, accesJournal, transactions]);

  const peutTraiter =
    selection !== null &&
    (selection.statut === 'NOUVELLE' || selection.statut === 'EN_COURS');

  function ouvrir(alerte: AlerteIA) {
    setSelectionId(alerte.id);
    // Une alerte neuve passe naturellement « en cours » ; une alerte déjà
    // prise en charge est plus souvent close.
    setNouveauStatut(alerte.statut === 'NOUVELLE' ? 'EN_COURS' : 'RESOLUE');
    setCommentaire(alerte.commentaire ?? '');
    setErreurCommentaire(undefined);
  }

  function fermer() {
    setSelectionId(null);
    setErreurCommentaire(undefined);
  }

  function enregistrer() {
    if (!selection) return;

    if (commentaire.trim().length < LONGUEUR_MIN_COMMENTAIRE) {
      setErreurCommentaire(
        `Le commentaire doit comporter au moins ${LONGUEUR_MIN_COMMENTAIRE} caractères : il justifie la décision dans la piste d’audit.`,
      );
      return;
    }

    traiterAlerte(selection.id, nouveauStatut, commentaire.trim());
    pousserToast(
      'succes',
      `Alerte ${selection.id} classée « ${LIBELLES_STATUT[nouveauStatut]} »`,
      'La décision et son commentaire ont été scellés dans le journal d’audit.',
    );
    fermer();
  }

  function suspendreCarte() {
    if (!carteAlerte) return;
    changerStatutCarte(carteAlerte.id, 'SUSPENDUE');
    pousserToast(
      'attention',
      `Carte ${carteAlerte.uid} suspendue`,
      'Toute présentation de cette carte sera refusée aux lecteurs et aux terminaux de paiement.',
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* -- Indicateurs de la file -------------------------------------- */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Nouvelles alertes"
          valeur={stats.nouvelles}
          unite="à traiter"
          detail="Anomalies pas encore prises en charge"
          icone={<Inbox className="size-4" aria-hidden="true" />}
          ton={stats.nouvelles > 0 ? 'danger' : 'succes'}
        />
        <Indicateur
          libelle="En cours d’analyse"
          valeur={stats.enCours}
          unite="alertes"
          detail="Investigation ouverte par la sécurité"
          icone={<Timer className="size-4" aria-hidden="true" />}
          ton="attention"
        />
        <Indicateur
          libelle="Critiques non résolues"
          valeur={stats.critiques}
          unite="alertes"
          detail="Gravité critique, dossier encore ouvert"
          icone={<TriangleAlert className="size-4" aria-hidden="true" />}
          ton={stats.critiques > 0 ? 'danger' : 'succes'}
        />
        <Indicateur
          libelle="Taux de faux positifs"
          valeur={stats.tauxFauxPositifs.toFixed(1)}
          unite="%"
          detail={`${stats.fauxPositifs} sur ${stats.traitees} alertes traitées`}
          icone={<Percent className="size-4" aria-hidden="true" />}
          ton="ia"
        />
      </div>

      {/* -- Alertes réellement enregistrées en base ---------------------- */}
      {connecteApi && <AlertesDistantes />}

      {/* -- File de traitement ------------------------------------------ */}
      <Panneau
        titre="File de traitement des anomalies"
        soustitre={`Le moteur lève une alerte au-delà de ${SEUIL_ANOMALIE}/100. Ouvrez une ligne pour consulter le détail complet du verdict et la classer.`}
        sansPadding
      >
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          <Onglets
            onglets={onglets}
            actif={onglet}
            onChange={setOnglet}
            label="Filtrer les alertes par statut de traitement"
          />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_13rem_16rem]">
            <Recherche
              valeur={recherche}
              onChange={setRecherche}
              label="Rechercher une alerte par employé, type ou zone"
              placeholder="Employé, type d’alerte, zone…"
            />
            <Liste
              value={filtreGravite}
              onChange={(e) =>
                setFiltreGravite(e.target.value as 'TOUTES' | Gravite)
              }
              aria-label="Filtrer par gravité"
            >
              <option value="TOUTES">Toutes les gravités</option>
              {GRAVITES.map((gravite) => (
                <option key={gravite} value={gravite}>
                  Gravité {LIBELLES_GRAVITE[gravite].toLowerCase()}
                </option>
              ))}
            </Liste>
            <Liste
              value={filtreType}
              onChange={(e) => setFiltreType(e.target.value as 'TOUS' | TypeAlerte)}
              aria-label="Filtrer par type d’alerte"
            >
              <option value="TOUS">Tous les types d’alerte</option>
              {(Object.keys(TYPES_ALERTE) as TypeAlerte[]).map((type) => (
                <option key={type} value={type}>
                  {TYPES_ALERTE[type].libelle}
                </option>
              ))}
            </Liste>
          </div>
        </div>

        <Tableau
          colonnes={colonnes}
          lignes={lignes}
          cleLigne={(alerte) => alerte.id}
          onLigneClick={ouvrir}
          legende="Alertes du moteur de détection d’anomalies, triées par gravité décroissante puis par date"
          triInitial={{ cle: 'gravite', sens: 'desc' }}
          videTitre="Aucune alerte dans cette file"
          videMessage="Aucune anomalie ne correspond aux filtres sélectionnés. Élargissez la recherche ou changez d’onglet."
        />
      </Panneau>

      {/* -- Détail complet de l'alerte ---------------------------------- */}
      <Tiroir
        ouvert={selection !== null}
        onFermer={fermer}
        titre={selection ? TYPES_ALERTE[selection.type].libelle : ''}
        soustitre={selection?.message}
        pied={
          selection ? (
            <>
              {carteAlerte && (
                <Bouton
                  variante="danger"
                  className="mr-auto"
                  disabled={carteAlerte.statut !== 'ACTIVE'}
                  title={
                    carteAlerte.statut === 'ACTIVE'
                      ? `Bloquer immédiatement la carte ${carteAlerte.uid}`
                      : `Carte déjà ${LIBELLES_STATUT_CARTE[carteAlerte.statut].toLowerCase()}`
                  }
                  iconeGauche={<Ban className="size-4" aria-hidden="true" />}
                  onClick={() => setSuspensionOuverte(true)}
                >
                  Suspendre la carte
                </Bouton>
              )}
              <Bouton variante="fantome" onClick={fermer}>
                Fermer
              </Bouton>
              {peutTraiter && (
                <Bouton variante="primaire" onClick={enregistrer}>
                  Enregistrer le traitement
                </Bouton>
              )}
            </>
          ) : undefined
        }
      >
        {selection && (
          <div className="flex flex-col gap-4">
            {/* En-tête : type, gravité, statut, horodatage */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Etiquette ton={TONS_GRAVITE[selection.gravite]} pastille>
                  Gravité {LIBELLES_GRAVITE[selection.gravite].toLowerCase()}
                </Etiquette>
                <Etiquette ton={TONS_STATUT[selection.statut]}>
                  {LIBELLES_STATUT[selection.statut]}
                </Etiquette>
                <Etiquette ton="ia">{TYPES_ALERTE[selection.type].libelle}</Etiquette>
                <Mono className="text-text-dim">{selection.id}</Mono>
              </div>
              <p className="inline-flex items-center gap-1.5 text-xs text-text-dim">
                <Clock className="size-3.5" aria-hidden="true" />
                <span className="tabular">
                  {formaterDateHeure(selection.horodatage)}
                </span>
                <span>· {formaterRelatif(selection.horodatage)}</span>
              </p>
              <p className="text-sm leading-relaxed text-text-muted">
                {TYPES_ALERTE[selection.type].description}
              </p>
            </div>

            {/* Analyse du moteur — explication du verdict */}
            <section className="rounded-lg border border-ai/30 bg-ai-soft p-4">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
                <BrainCircuit className="size-4 text-ai" aria-hidden="true" />
                Analyse du moteur IA
              </h3>

              <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
                <p className="flex items-baseline gap-1.5">
                  <span className="text-3xl font-semibold tabular text-text">
                    {selection.score}
                  </span>
                  <span className="text-sm text-text-muted">/ 100</span>
                </p>
                <JaugeScore score={selection.score} />
              </div>

              <p className="mt-2.5 text-xs leading-relaxed text-text-muted">
                Le seuil de déclenchement est fixé à {SEUIL_ANOMALIE}/100 : en deçà,
                l’événement est journalisé sans alerte. Le score n’est pas un verdict
                opaque — il est la somme des facteurs ci-dessous, que le moteur a
                relevés sur cet événement précis.
              </p>

              <h4 className="mt-4 text-xs font-semibold tracking-wide text-text-muted uppercase">
                Facteurs retenus ({selection.facteurs.length})
              </h4>
              {selection.facteurs.length > 0 ? (
                <ul className="mt-2 flex flex-col gap-2">
                  {selection.facteurs.map((facteur) => (
                    <li
                      key={facteur}
                      className="flex items-start gap-2.5 text-sm leading-relaxed text-text"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-1.5 size-1.5 shrink-0 rounded-full bg-ai"
                      />
                      <span>{facteur}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-sm text-text-muted">
                  Aucun facteur détaillé n’a été enregistré pour cette alerte.
                </p>
              )}
            </section>

            {/* Employé concerné et sa carte */}
            <Section
              titre="Employé concerné"
              icone={<User className="size-3.5" aria-hidden="true" />}
            >
              {employeAlerte ? (
                <div className="flex flex-col gap-3">
                  <div className="flex items-center gap-3">
                    <Avatar
                      initiales={initiales(employeAlerte.prenom, employeAlerte.nom)}
                      taille="lg"
                    />
                    <div className="min-w-0">
                      <p className="font-medium text-text">
                        {employeAlerte.prenom} {employeAlerte.nom}
                      </p>
                      <p className="text-xs text-text-dim">
                        <Mono>{employeAlerte.matricule}</Mono> · {employeAlerte.poste}
                      </p>
                    </div>
                  </div>
                  <dl>
                    <LigneDefinition libelle="Service">
                      {employeAlerte.service}
                    </LigneDefinition>
                    <LigneDefinition libelle="Poste">
                      {employeAlerte.poste}
                    </LigneDefinition>
                    <LigneDefinition libelle="Horaires habituels">
                      <span className="tabular">
                        {employeAlerte.horaireDebut} – {employeAlerte.horaireFin}
                      </span>
                    </LigneDefinition>
                    <LigneDefinition libelle="Statut de l’employé">
                      <Etiquette
                        ton={employeAlerte.statut === 'ACTIF' ? 'succes' : 'danger'}
                      >
                        {LIBELLES_STATUT_EMPLOYE[employeAlerte.statut]}
                      </Etiquette>
                    </LigneDefinition>
                    <LigneDefinition libelle="Carte présentée">
                      <Mono>{selection.carteUid ?? '—'}</Mono>
                    </LigneDefinition>
                    {carteAlerte && (
                      <>
                        <LigneDefinition libelle="Statut de la carte">
                          <Etiquette
                            ton={TONS_STATUT_CARTE[carteAlerte.statut]}
                            pastille
                          >
                            {LIBELLES_STATUT_CARTE[carteAlerte.statut]}
                          </Etiquette>
                        </LigneDefinition>
                        <LigneDefinition libelle="Habilitation de la carte">
                          Niveau {carteAlerte.niveauHabilitation} ·{' '}
                          {NIVEAUX_SECURITE[carteAlerte.niveauHabilitation].libelle}
                        </LigneDefinition>
                        <LigneDefinition libelle="Solde du porte-monnaie">
                          <span className="tabular">
                            {formaterMontant(carteAlerte.solde)}
                          </span>
                        </LigneDefinition>
                        <LigneDefinition libelle="Compteur d’authentification">
                          <span className="tabular">{carteAlerte.compteurAuth}</span>
                        </LigneDefinition>
                      </>
                    )}
                  </dl>
                </div>
              ) : (
                <p className="text-sm text-text-muted">
                  Aucun employé n’est rattaché à cette alerte : la carte{' '}
                  <Mono>{selection.carteUid ?? '—'}</Mono> n’a pas été reconnue par le
                  système.
                </p>
              )}
            </Section>

            {/* Zone concernée */}
            {zoneAlerte && (
              <Section
                titre="Zone concernée"
                icone={<MapPin className="size-3.5" aria-hidden="true" />}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium text-text">{zoneAlerte.nom}</p>
                  <Mono className="text-text-dim">{zoneAlerte.code}</Mono>
                  <NiveauZone
                    niveau={zoneAlerte.niveauSecurite}
                    libelle={NIVEAUX_SECURITE[zoneAlerte.niveauSecurite].libelle}
                  />
                </div>
                <dl className="mt-2">
                  <LigneDefinition libelle="Bâtiment">
                    {zoneAlerte.batiment}
                  </LigneDefinition>
                  <LigneDefinition libelle="Horaires d’ouverture">
                    <span className="tabular">
                      {zoneAlerte.ouvertureDebut} – {zoneAlerte.ouvertureFin}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Règle du niveau">
                    {NIVEAUX_SECURITE[zoneAlerte.niveauSecurite].description}
                  </LigneDefinition>
                  <LigneDefinition libelle="Lecteur d’entrée">
                    <Mono>{zoneAlerte.lecteurId}</Mono>
                  </LigneDefinition>
                </dl>
              </Section>
            )}

            {/* Événement source */}
            <Section
              titre="Événement à l’origine de l’alerte"
              icone={
                evenement?.genre === 'TRANSACTION' ? (
                  <Receipt className="size-3.5" aria-hidden="true" />
                ) : (
                  <DoorOpen className="size-3.5" aria-hidden="true" />
                )
              }
            >
              {evenement === null ? (
                <p className="text-sm text-text-muted">
                  L’événement source <Mono>{selection.evenementId ?? '—'}</Mono> n’est
                  plus présent dans l’historique conservé en ligne.
                </p>
              ) : evenement.genre === 'ACCES' ? (
                <dl>
                  <LigneDefinition libelle="Nature">
                    Badgeage sur lecteur RFID
                  </LigneDefinition>
                  <LigneDefinition libelle="Référence">
                    <Mono>{evenement.acces.id}</Mono>
                  </LigneDefinition>
                  <LigneDefinition libelle="Horodatage">
                    <span className="tabular">
                      {formaterDateHeure(evenement.acces.horodatage)}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Sens du passage">
                    {evenement.acces.sens === 'ENTREE' ? 'Entrée' : 'Sortie'}
                  </LigneDefinition>
                  <LigneDefinition libelle="Décision">
                    <Etiquette
                      ton={
                        evenement.acces.resultat === 'AUTORISE' ? 'succes' : 'danger'
                      }
                      pastille
                    >
                      {evenement.acces.resultat === 'AUTORISE'
                        ? 'Accès autorisé'
                        : 'Accès refusé'}
                    </Etiquette>
                  </LigneDefinition>
                  {evenement.acces.motifRefus && (
                    <LigneDefinition libelle="Motif du refus">
                      {MOTIFS_REFUS[evenement.acces.motifRefus]}
                    </LigneDefinition>
                  )}
                  <LigneDefinition libelle="Lecteur">
                    <Mono>{evenement.acces.lecteurId}</Mono>
                  </LigneDefinition>
                  <LigneDefinition libelle="Carte présentée">
                    <Mono>{evenement.acces.carteUid}</Mono>
                  </LigneDefinition>
                  <LigneDefinition libelle="Score au moment du passage">
                    <span className="tabular">{evenement.acces.scoreIA}/100</span>
                  </LigneDefinition>
                </dl>
              ) : (
                <dl>
                  <LigneDefinition libelle="Nature">
                    Paiement sur terminal monétique
                  </LigneDefinition>
                  <LigneDefinition libelle="Référence">
                    <Mono>{evenement.transaction.reference}</Mono>
                  </LigneDefinition>
                  <LigneDefinition libelle="Horodatage">
                    <span className="tabular">
                      {formaterDateHeure(evenement.transaction.horodatage)}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Libellé">
                    {evenement.transaction.libelle}
                  </LigneDefinition>
                  <LigneDefinition libelle="Point de vente">
                    {POINTS_VENTE[evenement.transaction.pointVente]}
                  </LigneDefinition>
                  <LigneDefinition libelle="Montant">
                    <span className="tabular">
                      {formaterMontant(evenement.transaction.montant)}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Décision">
                    <Etiquette
                      ton={
                        evenement.transaction.statut === 'VALIDEE'
                          ? 'succes'
                          : 'danger'
                      }
                      pastille
                    >
                      {evenement.transaction.statut === 'VALIDEE'
                        ? 'Paiement validé'
                        : 'Paiement refusé'}
                    </Etiquette>
                  </LigneDefinition>
                  {evenement.transaction.motifRefus && (
                    <LigneDefinition libelle="Motif du refus">
                      {MOTIFS_REFUS_TRANSACTION[evenement.transaction.motifRefus]}
                    </LigneDefinition>
                  )}
                  <LigneDefinition libelle="Terminal">
                    <Mono>{evenement.transaction.terminalId}</Mono>
                  </LigneDefinition>
                  <LigneDefinition libelle="Solde après opération">
                    <span className="tabular">
                      {formaterMontant(evenement.transaction.soldeApres)}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Score au moment du paiement">
                    <span className="tabular">
                      {evenement.transaction.scoreIA}/100
                    </span>
                  </LigneDefinition>
                </dl>
              )}
            </Section>

            {/* Traitement déjà enregistré */}
            {selection.dateTraitement && (
              <Section
                titre="Traitement enregistré"
                icone={<BadgeCheck className="size-3.5" aria-hidden="true" />}
              >
                <dl>
                  <LigneDefinition libelle="Traitée par">
                    {selection.traitePar ?? '—'}
                  </LigneDefinition>
                  <LigneDefinition libelle="Date de traitement">
                    <span className="tabular">
                      {formaterDateHeure(selection.dateTraitement)}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Classement retenu">
                    <Etiquette ton={TONS_STATUT[selection.statut]}>
                      {LIBELLES_STATUT[selection.statut]}
                    </Etiquette>
                  </LigneDefinition>
                </dl>
                {selection.commentaire && (
                  <p className="mt-2.5 rounded-lg bg-surface-2 p-3 text-sm leading-relaxed text-text-muted">
                    {selection.commentaire}
                  </p>
                )}
              </Section>
            )}

            {/* Formulaire de traitement */}
            {peutTraiter && (
              <Section
                titre="Traiter l’alerte"
                icone={<ListChecks className="size-3.5" aria-hidden="true" />}
              >
                <div className="flex flex-col gap-4">
                  <Champ
                    label="Classement de l’alerte"
                    obligatoire
                    aide="Le statut retenu est inscrit tel quel dans la piste d’audit."
                  >
                    {(proprietes) => (
                      <Liste
                        {...proprietes}
                        value={nouveauStatut}
                        onChange={(e) =>
                          setNouveauStatut(e.target.value as StatutAlerte)
                        }
                      >
                        {STATUTS_TRAITEMENT.map((statut) => (
                          <option key={statut} value={statut}>
                            {LIBELLES_STATUT[statut]}
                          </option>
                        ))}
                      </Liste>
                    )}
                  </Champ>

                  <Champ
                    label="Commentaire de traitement"
                    obligatoire
                    erreur={erreurCommentaire}
                    aide={`Au moins ${LONGUEUR_MIN_COMMENTAIRE} caractères : décrivez la vérification menée et la conclusion.`}
                  >
                    {(proprietes) => (
                      <ZoneTexte
                        {...proprietes}
                        value={commentaire}
                        onChange={(e) => {
                          setCommentaire(e.target.value);
                          if (erreurCommentaire) setErreurCommentaire(undefined);
                        }}
                        placeholder="Employé contacté, intervention de maintenance confirmée par le chef d’atelier…"
                      />
                    )}
                  </Champ>
                </div>
              </Section>
            )}
          </div>
        )}
      </Tiroir>

      <Confirmation
        ouvert={suspensionOuverte}
        onFermer={() => setSuspensionOuverte(false)}
        onConfirmer={suspendreCarte}
        titre="Suspendre la carte du porteur ?"
        message={
          carteAlerte
            ? `La carte ${carteAlerte.uid}${
                employeAlerte
                  ? ` de ${employeAlerte.prenom} ${employeAlerte.nom}`
                  : ''
              } sera immédiatement refusée à tous les lecteurs d’accès et à tous les terminaux de paiement. L’opération est tracée dans la piste d’audit et reste réversible depuis l’écran Cartes.`
            : ''
        }
        libelleConfirmation="Suspendre la carte"
        destructif
      />
    </div>
  );
}
