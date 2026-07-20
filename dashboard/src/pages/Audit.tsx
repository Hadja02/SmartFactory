/**
 * Piste d'audit scellée par HMAC-SHA256.
 *
 * L'écran a un objectif de démonstration : rendre la non-répudiation
 * visible. Le bandeau de vérification recalcule la chaîne complète, l'outil
 * de falsification montre qu'une altération silencieuse est impossible, et
 * le détail d'une entrée expose la charge utile exacte soumise au HMAC.
 */

import { useMemo, useState } from 'react';
import {
  Activity,
  FileLock2,
  FlaskConical,
  KeyRound,
  Link2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
  Users,
} from 'lucide-react';
import {
  Bouton,
  Confirmation,
  Dialogue,
  Etiquette,
  Indicateur,
  LigneDefinition,
  Liste,
  Mono,
  Panneau,
  Recherche,
  Tableau,
  cx,
  type Colonne,
  type TonEtiquette,
} from '@/components/ui';
import { EtatRequete, SourceDonnees } from '@/components/ui';
import { useStore } from '@/store/useStore';
import { useApi } from '@/store/useApi';
import { useRequete } from '@/lib/useRequete';
import { ErreurApi, audit as auditApi, messageErreur, versEntreeAudit } from '@/lib/api';
import { chargeUtileAudit, scellerEntree } from '@/lib/audit';
import { formaterDateHeure, formaterNombre, formaterRelatif } from '@/lib/format';
import { ACTIONS_AUDIT, ROLE_LABELS } from '@/types';
import type { ActionAudit, JournalAudit, Role } from '@/types';

const TONS_ROLE: Record<Role, TonEtiquette> = {
  ADMIN_SECURITE: 'danger',
  SUPERVISEUR: 'info',
  EMPLOYE: 'neutre',
};

/** Schéma du chaînage, affiché dans l'encart pédagogique. */
const MAILLONS: Array<[string, string]> = [
  ['Entrée n − 1', 'HMAC(contenu · sceau n − 2)'],
  ['Entrée n', 'HMAC(contenu · sceau n − 1)'],
  ['Entrée n + 1', 'HMAC(contenu · sceau n)'],
];

const JOUR_MS = 86_400_000;

/* ------------------------------------------------------------------ */
/* Journal d'audit du serveur                                           */
/* ------------------------------------------------------------------ */

/**
 * Piste d'audit réelle, avec ses trois opérations : lecture, vérification
 * de la chaîne, ancrage cryptographique.
 *
 * Le mécanisme diffère de celui de la maquette. Ici la chaîne est un
 * chaînage de condensés SHA-256 calculés par le serveur, et
 * `GET /audit/verifier-integrite` la rejoue intégralement depuis
 * l'entrée de genèse — c'est le serveur qui vérifie, pas le navigateur,
 * puisque lui seul détient les données d'origine.
 *
 * L'ancrage (`POST /audit/checkpoint`) ferme l'angle mort du chaînage
 * seul : un administrateur de base pourrait réécrire toute la chaîne de
 * bout en bout, mais pas forger la signature Ed25519 qui la scelle.
 */
function JournalDistant() {
  const pousserToast = useStore((etat) => etat.pousserToast);
  const [ancrageEnCours, setAncrageEnCours] = useState(false);
  const [limite, setLimite] = useState(100);

  const requeteEntrees = useRequete(
    (signal) => auditApi.lister({ limite }, signal),
    [limite],
  );
  const requeteIntegrite = useRequete((signal) => auditApi.verifierIntegrite(signal), []);

  const entrees = useMemo(
    () => (requeteEntrees.donnees ?? []).map(versEntreeAudit),
    [requeteEntrees.donnees],
  );
  const integrite = requeteIntegrite.donnees;

  function reverifier() {
    requeteIntegrite.recharger();
    requeteEntrees.recharger();
  }

  async function ancrer() {
    setAncrageEnCours(true);
    try {
      const checkpoint = await auditApi.creerCheckpoint();
      pousserToast(
        'succes',
        `Checkpoint n° ${checkpoint.id_checkpoint} signé`,
        `Entrée n° ${checkpoint.id_audit_couvert} ancrée — clé ${checkpoint.empreinte_cle_publique.slice(0, 16)}…`,
      );
      requeteEntrees.recharger();
    } catch (cause) {
      // Deux refus attendus méritent mieux qu'un message d'erreur brut :
      // la PKI non provisionnée, et une chaîne déjà ancrée à ce point.
      if (cause instanceof ErreurApi && cause.estNonConfigure) {
        pousserToast(
          'attention',
          'PKI non provisionnée',
          'Générez la paire de clés côté serveur (python -m securite.provisionner_cles) et renseignez PKI_PASSPHRASE.',
        );
      } else if (cause instanceof ErreurApi && cause.statut === 409) {
        pousserToast(
          'info',
          'Déjà ancré',
          'La dernière entrée du journal porte déjà un checkpoint : rien de neuf à sceller.',
        );
      } else {
        pousserToast('erreur', 'Ancrage refusé', messageErreur(cause));
      }
    } finally {
      setAncrageEnCours(false);
    }
  }

  const colonnes: Array<Colonne<JournalAudit>> = [
    {
      cle: 'sequence',
      entete: 'N°',
      largeur: '5rem',
      valeurTri: (e) => e.sequence,
      rendu: (e) => <span className="tabular text-text-muted">{e.sequence}</span>,
    },
    {
      cle: 'horodatage',
      entete: 'Horodatage',
      largeur: '11rem',
      valeurTri: (e) => e.horodatage,
      rendu: (e) => (
        <span className="tabular whitespace-nowrap text-text">
          {formaterDateHeure(e.horodatage)}
        </span>
      ),
    },
    {
      cle: 'acteur',
      entete: 'Acteur',
      valeurTri: (e) => e.acteurNom,
      rendu: (e) => (
        <div className="flex flex-col gap-0.5">
          <span className="text-text">{e.acteurNom}</span>
          <Etiquette ton={TONS_ROLE[e.acteurRole]}>{ROLE_LABELS[e.acteurRole]}</Etiquette>
        </div>
      ),
    },
    {
      cle: 'action',
      entete: 'Action',
      valeurTri: (e) => e.action,
      rendu: (e) => <span className="text-text">{ACTIONS_AUDIT[e.action]}</span>,
    },
    {
      cle: 'cible',
      entete: 'Cible',
      secondaire: true,
      valeurTri: (e) => e.cible,
      rendu: (e) => (
        <div className="flex flex-col gap-0.5">
          <span className="text-text-muted">{e.cible}</span>
          <span className="text-xs text-text-dim">{e.details}</span>
        </div>
      ),
    },
    {
      cle: 'hash',
      entete: 'Condensé',
      secondaire: true,
      rendu: (e) => (
        <Mono className="text-text-dim" titre={e.hmac}>
          {e.hmac.slice(0, 12)}…
        </Mono>
      ),
    },
  ];

  const chaineIntegre = integrite?.integre ?? false;

  return (
    <div className="flex flex-col gap-5">
      <section
        aria-live="polite"
        className={cx(
          'flex flex-wrap items-start gap-3 rounded-card border p-4 shadow-raised',
          requeteIntegrite.erreur
            ? 'border-border bg-surface'
            : chaineIntegre
              ? 'border-success/40 bg-success-soft'
              : 'border-danger/40 bg-danger-soft',
        )}
      >
        <span className="mt-0.5 shrink-0">
          {chaineIntegre ? (
            <ShieldCheck className="size-5 text-success" aria-hidden="true" />
          ) : (
            <ShieldAlert className="size-5 text-danger" aria-hidden="true" />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-text">
            {requeteIntegrite.chargement
              ? 'Vérification de la chaîne en cours…'
              : requeteIntegrite.erreur
                ? 'Vérification impossible'
                : chaineIntegre
                  ? 'Chaîne du serveur intègre'
                  : 'Chaîne du serveur corrompue'}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-text-muted">
            {requeteIntegrite.erreur ??
              (chaineIntegre
                ? 'Le serveur a rejoué toute la chaîne depuis l’entrée de genèse et recalculé chaque condensé, données avant/après comprises.'
                : `Première anomalie détectée à l’entrée n° ${integrite?.premiere_anomalie_id_audit ?? '—'} : son condensé ne correspond plus à son contenu.`)}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap gap-2">
          <Bouton
            taille="sm"
            onClick={reverifier}
            iconeGauche={<RefreshCw className="size-4" aria-hidden="true" />}
          >
            Revérifier
          </Bouton>
          <Bouton
            taille="sm"
            variante="primaire"
            chargement={ancrageEnCours}
            onClick={() => void ancrer()}
            iconeGauche={<KeyRound className="size-4" aria-hidden="true" />}
          >
            Ancrer (signature Ed25519)
          </Bouton>
        </div>
      </section>

      <Panneau
        titre="Journal d’audit du serveur"
        soustitre="GET /audit — chaînage SHA-256 calculé en base, un verrou consultatif prévient les fourches."
        sansPadding
        actions={
          <div className="flex items-center gap-2">
            <SourceDonnees distante detail={`${entrees.length} entrées`} />
            <Liste
              aria-label="Nombre d’entrées à charger"
              value={String(limite)}
              onChange={(evenement) => setLimite(Number(evenement.target.value))}
              className="h-9 w-auto text-xs"
            >
              <option value="50">50 dernières</option>
              <option value="100">100 dernières</option>
              <option value="500">500 dernières</option>
            </Liste>
          </div>
        }
      >
        <EtatRequete
          chargement={requeteEntrees.chargement}
          erreur={requeteEntrees.erreur}
          onReessayer={requeteEntrees.recharger}
        >
          <Tableau
            colonnes={colonnes}
            lignes={entrees}
            cleLigne={(e) => e.id}
            legende="Entrées du journal d’audit du serveur"
            triInitial={{ cle: 'sequence', sens: 'desc' }}
            videTitre="Journal vide"
            videMessage="Aucune action sensible n’a encore été journalisée côté serveur."
          />
        </EtatRequete>
      </Panneau>
    </div>
  );
}

export default function Audit() {
  const journalAudit = useStore((etat) => etat.journalAudit);
  const auditFalsifie = useStore((etat) => etat.auditFalsifie);
  const verifierIntegrite = useStore((etat) => etat.verifierIntegrite);
  const falsifierEntreeAudit = useStore((etat) => etat.falsifierEntreeAudit);
  const restaurerJournalAudit = useStore((etat) => etat.restaurerJournalAudit);
  const pousserToast = useStore((etat) => etat.pousserToast);
  const connecteApi = useApi((etat) => etat.jeton !== null);

  const [relances, setRelances] = useState(0);
  const [recherche, setRecherche] = useState('');
  const [filtreAction, setFiltreAction] = useState<'TOUTES' | ActionAudit>('TOUTES');
  const [filtreActeur, setFiltreActeur] = useState('TOUS');
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [falsificationOuverte, setFalsificationOuverte] = useState(false);

  /* La vérification recalcule tous les sceaux de la chaîne : on ne la
     relance qu'au changement du journal ou sur demande de l'opérateur,
     d'où le compteur de relances en dépendance. Le numéro de passe est
     affiché pour que l'opérateur voie que le calcul a bien été refait,
     même quand le verdict est inchangé. */
  const verification = useMemo(
    () => ({
      ...verifierIntegrite(),
      total: journalAudit.length,
      passe: relances + 1,
    }),
    [journalAudit, verifierIntegrite, relances],
  );

  const stats = useMemo(() => {
    const limite = Date.now() - JOUR_MS;
    return {
      total: journalAudit.length,
      recentes: journalAudit.filter(
        (entree) => new Date(entree.horodatage).getTime() >= limite,
      ).length,
      acteurs: new Set(journalAudit.map((entree) => entree.acteurId)).size,
    };
  }, [journalAudit]);

  /** Acteurs distincts présents dans le journal, pour la liste de filtrage. */
  const acteurs = useMemo(() => {
    const index = new Map<string, string>();
    for (const entree of journalAudit) index.set(entree.acteurId, entree.acteurNom);
    return [...index.entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'));
  }, [journalAudit]);

  /** Entrée visée par la démonstration : au milieu de la chaîne. */
  const entreeCible = useMemo(
    () => journalAudit[Math.floor(journalAudit.length / 2)] ?? null,
    [journalAudit],
  );

  const lignes = useMemo(() => {
    const terme = recherche.trim().toLowerCase();

    return journalAudit.filter((entree) => {
      if (filtreAction !== 'TOUTES' && entree.action !== filtreAction) return false;
      if (filtreActeur !== 'TOUS' && entree.acteurId !== filtreActeur) return false;
      if (!terme) return true;
      return `${entree.acteurNom} ${entree.cible} ${entree.details}`
        .toLowerCase()
        .includes(terme);
    });
  }, [journalAudit, recherche, filtreAction, filtreActeur]);

  const colonnes: Array<Colonne<JournalAudit>> = useMemo(
    () => [
      {
        cle: 'sequence',
        entete: 'N°',
        largeur: '5.5rem',
        aligne: 'droite',
        valeurTri: (entree) => entree.sequence,
        rendu: (entree) => (
          <Mono className="tabular text-text-muted">
            {String(entree.sequence).padStart(4, '0')}
          </Mono>
        ),
      },
      {
        cle: 'horodatage',
        entete: 'Horodatage',
        largeur: '11rem',
        valeurTri: (entree) => new Date(entree.horodatage).getTime(),
        rendu: (entree) => (
          <div>
            <p className="tabular text-text-muted">
              {formaterDateHeure(entree.horodatage)}
            </p>
            <p className="text-xs text-text-dim">
              {formaterRelatif(entree.horodatage)}
            </p>
          </div>
        ),
      },
      {
        cle: 'acteur',
        entete: 'Acteur',
        largeur: '13rem',
        valeurTri: (entree) => entree.acteurNom,
        rendu: (entree) => (
          <div className="min-w-0">
            <p className="truncate text-text">{entree.acteurNom}</p>
            <Etiquette ton={TONS_ROLE[entree.acteurRole]} className="mt-0.5">
              {ROLE_LABELS[entree.acteurRole]}
            </Etiquette>
          </div>
        ),
      },
      {
        cle: 'action',
        entete: 'Action',
        largeur: '11rem',
        valeurTri: (entree) => ACTIONS_AUDIT[entree.action],
        rendu: (entree) => (
          <Etiquette ton="info">{ACTIONS_AUDIT[entree.action]}</Etiquette>
        ),
      },
      {
        cle: 'cible',
        entete: 'Cible',
        rendu: (entree) => (
          <p className="max-w-56 truncate text-text-muted" title={entree.cible}>
            {entree.cible}
          </p>
        ),
      },
      {
        cle: 'details',
        entete: 'Détails',
        secondaire: true,
        rendu: (entree) => (
          <p className="max-w-80 truncate text-text-dim" title={entree.details}>
            {entree.details}
          </p>
        ),
      },
      {
        cle: 'hmac',
        entete: 'Sceau HMAC',
        largeur: '9.5rem',
        secondaire: true,
        rendu: (entree) => (
          <Mono titre={entree.hmac} className="text-text-dim">
            {entree.hmac.slice(0, 12)}…
          </Mono>
        ),
      },
    ],
    [],
  );

  const selection = useMemo(
    () => journalAudit.find((entree) => entree.id === selectionId) ?? null,
    [journalAudit, selectionId],
  );

  /** Recalcul du sceau de l'entrée ouverte, à partir du contenu affiché. */
  const detail = useMemo(() => {
    if (!selection) return null;
    const { hmac, ...base } = selection;
    const recalcule = scellerEntree(base);
    return {
      charge: chargeUtileAudit(base),
      recalcule,
      valide: recalcule === hmac,
    };
  }, [selection]);

  function relancer() {
    setRelances((n) => n + 1);
    // La vérification est synchrone : on peut annoncer son verdict aussitôt.
    const resultat = verifierIntegrite();
    pousserToast(
      resultat.valide ? 'succes' : 'erreur',
      resultat.valide ? 'Chaîne d’audit vérifiée' : 'Chaîne d’audit corrompue',
      resultat.message,
    );
  }

  function falsifier() {
    if (!entreeCible) return;
    falsifierEntreeAudit(entreeCible.id);
    pousserToast(
      'attention',
      `Entrée n° ${entreeCible.sequence} falsifiée`,
      'Son contenu a été modifié sans recalcul du sceau : la chaîne est désormais invalide.',
    );
  }

  function restaurer() {
    restaurerJournalAudit();
    pousserToast(
      'succes',
      'Journal restauré',
      'La chaîne scellée d’origine a été rechargée et redevient vérifiable de bout en bout.',
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* -- Piste d'audit réelle, quand une session API est ouverte ------ */}
      {connecteApi && <JournalDistant />}

      {/* -- Bandeau de vérification ------------------------------------- */}
      <section
        aria-live="polite"
        className={cx(
          'flex flex-wrap items-start gap-3 rounded-card border p-4 shadow-raised',
          verification.valide
            ? 'border-success/40 bg-success-soft'
            : 'border-danger/40 bg-danger-soft',
        )}
      >
        <span className="mt-0.5 shrink-0">
          {verification.valide ? (
            <ShieldCheck className="size-5 text-success" aria-hidden="true" />
          ) : (
            <ShieldAlert className="size-5 text-danger" aria-hidden="true" />
          )}
        </span>

        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-text">
            {verification.valide
              ? 'Piste d’audit intègre'
              : 'Intégrité de la piste d’audit compromise'}
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-text-muted">
            {verification.message}
          </p>
          <p className="mt-1 text-xs text-text-dim tabular">
            Vérification n° {verification.passe} ·{' '}
            {formaterNombre(verification.entreesVerifiees)} entrée
            {verification.entreesVerifiees > 1 ? 's' : ''} recalculée
            {verification.entreesVerifiees > 1 ? 's' : ''} sur{' '}
            {formaterNombre(verification.total)} — algorithme HMAC-SHA256.
          </p>

          {!verification.valide && verification.premiereEntreeInvalide !== null && (
            <p className="mt-2.5 inline-flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-bg/50 px-3 py-1.5">
              <TriangleAlert className="size-4 text-danger" aria-hidden="true" />
              <span className="text-sm text-text-muted">Première entrée fautive :</span>
              <Mono className="text-base font-semibold text-danger tabular">
                n° {verification.premiereEntreeInvalide}
              </Mono>
            </p>
          )}
        </div>

        <Bouton
          onClick={relancer}
          iconeGauche={<RefreshCw className="size-4" aria-hidden="true" />}
        >
          Relancer la vérification
        </Bouton>
      </section>

      {/* -- Indicateurs -------------------------------------------------- */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Entrées scellées"
          valeur={formaterNombre(stats.total)}
          unite="entrées"
          detail="Chaînées de la première à la dernière"
          icone={<FileLock2 className="size-4" aria-hidden="true" />}
          ton="info"
        />
        <Indicateur
          libelle="Actions sensibles · 24 h"
          valeur={stats.recentes}
          unite="opérations"
          detail="Seules les opérations sensibles sont tracées"
          icone={<Activity className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Acteurs distincts"
          valeur={stats.acteurs}
          unite="comptes"
          detail="Identités ayant agi sur la console"
          icone={<Users className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Algorithme de scellement"
          valeur="HMAC-SHA256"
          detail="Clé détenue par le backend, jamais par le navigateur"
          icone={<KeyRound className="size-4" aria-hidden="true" />}
          ton="ia"
        />
      </div>

      {/* -- Pédagogie et démonstration ----------------------------------- */}
      <div className="grid gap-4 xl:grid-cols-2">
        <Panneau
          titre="Comment fonctionne le chaînage"
          soustitre="Le principe qui fonde la non-répudiation"
        >
          <p className="text-sm leading-relaxed text-text-muted">
            Chaque entrée est scellée par un HMAC-SHA256 qui couvre à la fois son
            propre contenu — séquence, horodatage, acteur, action, cible, détails,
            adresse IP — <strong className="font-medium text-text">et</strong> le sceau
            de l’entrée qui la précède. Les entrées forment donc une chaîne : modifier
            un seul caractère, ou supprimer une entrée, change son sceau et rompt le
            lien avec toutes les suivantes. La vérification recalcule la chaîne de bout
            en bout et désigne la première entrée dont le sceau ne correspond plus,
            si bien qu’aucune altération ne peut passer inaperçue. Dans le système
            cible, la clé de scellement réside côté backend, dans un module protégé :
            le navigateur ne peut donc ni forger ni recalculer un sceau valide.
          </p>

          <ul className="mt-4 flex flex-col gap-2">
            {MAILLONS.map(([titre, formule]) => (
              <li
                key={titre}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-surface-2 px-3 py-2"
              >
                <Link2 className="size-3.5 shrink-0 text-ai" aria-hidden="true" />
                <span className="text-sm font-medium text-text">{titre}</span>
                <Mono className="ml-auto text-xs text-text-dim">{formule}</Mono>
              </li>
            ))}
          </ul>
        </Panneau>

        <Panneau
          titre="Démonstration de l’intégrité"
          soustitre="Falsifier une entrée pour observer la détection"
        >
          <p className="text-sm leading-relaxed text-text-muted">
            L’outil altère le champ « détails » de l’entrée n°{' '}
            <span className="tabular text-text">{entreeCible?.sequence ?? '—'}</span>,
            située au milieu du journal, sans recalculer son sceau — exactement ce que
            ferait un attaquant ayant obtenu un accès à la base. Le bandeau de
            vérification vire alors au rouge et nomme l’entrée fautive : la
            démonstration prouve qu’une modification silencieuse du journal est
            impossible, et donc qu’aucun acteur ne peut nier après coup une action
            qui y figure.
          </p>

          {auditFalsifie && (
            <p
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-sm leading-relaxed text-text"
            >
              <TriangleAlert
                className="mt-0.5 size-4 shrink-0 text-warning"
                aria-hidden="true"
              />
              <span>
                Le journal affiché contient une entrée falsifiée : les données
                ci-dessous ne font plus foi. Restaurez le journal pour revenir à
                l’état scellé d’origine.
              </span>
            </p>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <Bouton
              variante="danger"
              disabled={!entreeCible || auditFalsifie}
              iconeGauche={<FlaskConical className="size-4" aria-hidden="true" />}
              onClick={() => setFalsificationOuverte(true)}
            >
              Falsifier une entrée
            </Bouton>
            <Bouton
              variante="secondaire"
              disabled={!auditFalsifie}
              iconeGauche={<RotateCcw className="size-4" aria-hidden="true" />}
              onClick={restaurer}
            >
              Restaurer le journal
            </Bouton>
          </div>
        </Panneau>
      </div>

      {/* -- Journal ------------------------------------------------------ */}
      <Panneau
        titre="Journal d’audit"
        soustitre="Chaque ligne est une entrée scellée. Ouvrez-en une pour inspecter son sceau et la charge utile signée."
        sansPadding
      >
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-[minmax(0,1fr)_15rem_15rem]">
          <Recherche
            valeur={recherche}
            onChange={setRecherche}
            label="Rechercher dans le journal d’audit par acteur, cible ou détails"
            placeholder="Acteur, cible, détails…"
          />
          <Liste
            value={filtreAction}
            onChange={(e) => setFiltreAction(e.target.value as 'TOUTES' | ActionAudit)}
            aria-label="Filtrer par action"
          >
            <option value="TOUTES">Toutes les actions</option>
            {(Object.keys(ACTIONS_AUDIT) as ActionAudit[]).map((action) => (
              <option key={action} value={action}>
                {ACTIONS_AUDIT[action]}
              </option>
            ))}
          </Liste>
          <Liste
            value={filtreActeur}
            onChange={(e) => setFiltreActeur(e.target.value)}
            aria-label="Filtrer par acteur"
          >
            <option value="TOUS">Tous les acteurs</option>
            {acteurs.map(([id, nom]) => (
              <option key={id} value={id}>
                {nom}
              </option>
            ))}
          </Liste>
        </div>

        <Tableau
          colonnes={colonnes}
          lignes={lignes}
          cleLigne={(entree) => entree.id}
          onLigneClick={(entree) => setSelectionId(entree.id)}
          legende="Journal d’audit scellé, de l’entrée la plus récente à la plus ancienne"
          triInitial={{ cle: 'sequence', sens: 'desc' }}
          parPage={20}
          videTitre="Aucune entrée d’audit"
          videMessage="Aucune entrée ne correspond aux filtres sélectionnés."
        />
      </Panneau>

      {/* -- Détail d'une entrée ------------------------------------------ */}
      <Dialogue
        ouvert={selection !== null}
        onFermer={() => setSelectionId(null)}
        titre={selection ? `Entrée d’audit n° ${selection.sequence}` : ''}
        description="Contenu scellé, sceaux de la chaîne et charge utile exacte soumise au HMAC."
        taille="lg"
        pied={
          <Bouton variante="secondaire" onClick={() => setSelectionId(null)}>
            Fermer
          </Bouton>
        }
      >
        {selection && detail && (
          <div className="flex flex-col gap-5">
            <p
              className={cx(
                'flex items-start gap-2 rounded-lg border px-3 py-2 text-sm leading-relaxed',
                detail.valide
                  ? 'border-success/40 bg-success-soft'
                  : 'border-danger/40 bg-danger-soft',
              )}
            >
              {detail.valide ? (
                <ShieldCheck
                  className="mt-0.5 size-4 shrink-0 text-success"
                  aria-hidden="true"
                />
              ) : (
                <ShieldAlert
                  className="mt-0.5 size-4 shrink-0 text-danger"
                  aria-hidden="true"
                />
              )}
              <span className="text-text">
                {detail.valide
                  ? 'Sceau conforme : le HMAC recalculé sur le contenu affiché est identique au sceau enregistré.'
                  : 'Sceau non conforme : le HMAC recalculé diffère du sceau enregistré, le contenu a été modifié après coup.'}
              </span>
            </p>

            <dl>
              <LigneDefinition libelle="Identifiant">
                <Mono>{selection.id}</Mono>
              </LigneDefinition>
              <LigneDefinition libelle="Numéro de séquence">
                <Mono className="tabular">{selection.sequence}</Mono>
              </LigneDefinition>
              <LigneDefinition libelle="Horodatage">
                <span className="tabular">
                  {formaterDateHeure(selection.horodatage)}
                </span>
              </LigneDefinition>
              <LigneDefinition libelle="Acteur">{selection.acteurNom}</LigneDefinition>
              <LigneDefinition libelle="Identifiant de l’acteur">
                <Mono>{selection.acteurId}</Mono>
              </LigneDefinition>
              <LigneDefinition libelle="Rôle">
                <Etiquette ton={TONS_ROLE[selection.acteurRole]}>
                  {ROLE_LABELS[selection.acteurRole]}
                </Etiquette>
              </LigneDefinition>
              <LigneDefinition libelle="Action">
                <Etiquette ton="info">{ACTIONS_AUDIT[selection.action]}</Etiquette>
              </LigneDefinition>
              <LigneDefinition libelle="Cible">{selection.cible}</LigneDefinition>
              <LigneDefinition libelle="Détails">{selection.details}</LigneDefinition>
              <LigneDefinition libelle="Adresse IP source">
                <Mono>{selection.adresseIp}</Mono>
              </LigneDefinition>
            </dl>

            <div className="flex flex-col gap-4">
              <div>
                <h3 className="text-xs font-semibold tracking-wide text-text-muted uppercase">
                  Sceau de l’entrée précédente
                </h3>
                <p className="mt-1.5 rounded-lg bg-surface-2 p-3 font-mono text-xs break-all text-text-dim">
                  {selection.hmacPrecedent}
                </p>
              </div>

              <div>
                <h3 className="text-xs font-semibold tracking-wide text-text-muted uppercase">
                  Sceau de cette entrée
                </h3>
                <p className="mt-1.5 rounded-lg bg-surface-2 p-3 font-mono text-xs break-all text-text">
                  {selection.hmac}
                </p>
              </div>

              {!detail.valide && (
                <div>
                  <h3 className="text-xs font-semibold tracking-wide text-danger uppercase">
                    Sceau recalculé sur le contenu affiché
                  </h3>
                  <p className="mt-1.5 rounded-lg border border-danger/30 bg-surface-2 p-3 font-mono text-xs break-all text-danger">
                    {detail.recalcule}
                  </p>
                </div>
              )}

              <div>
                <h3 className="text-xs font-semibold tracking-wide text-text-muted uppercase">
                  Charge utile scellée
                </h3>
                <p className="mt-1.5 bg-surface-2 p-3 rounded-lg break-all font-mono text-xs text-text-muted">
                  {detail.charge}
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-text-dim">
                  C’est exactement la chaîne passée au HMAC : les champs de l’entrée
                  concaténés par « | », le dernier élément étant le sceau de l’entrée
                  précédente. Modifier un seul de ces caractères produit un sceau
                  entièrement différent.
                </p>
              </div>
            </div>
          </div>
        )}
      </Dialogue>

      <Confirmation
        ouvert={falsificationOuverte}
        onFermer={() => setFalsificationOuverte(false)}
        onConfirmer={falsifier}
        titre="Falsifier une entrée du journal ?"
        message={
          entreeCible
            ? `Le contenu de l’entrée n° ${entreeCible.sequence} (${ACTIONS_AUDIT[entreeCible.action]} — ${entreeCible.cible}) sera modifié sans recalcul de son sceau. La chaîne deviendra invalide jusqu’à restauration du journal. Il s’agit d’un outil de démonstration : aucune donnée réelle n’est en jeu.`
            : ''
        }
        libelleConfirmation="Falsifier l’entrée"
        destructif
      />
    </div>
  );
}
