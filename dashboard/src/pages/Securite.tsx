/**
 * Paramètres de cybersécurité — écran de l'administrateur sécurité.
 *
 * Volontairement **informatif** : il documente le dispositif réellement en
 * place plutôt que d'exposer des réglages fictifs. Les valeurs affichées
 * sont lues dans le code (seuils du moteur IA, poids des règles, état de
 * la chaîne d'audit, parc de cartes) ; les mécanismes cryptographiques,
 * eux, relèvent du backend et du matériel.
 */

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CreditCard, KeyRound, Radar, ShieldCheck } from 'lucide-react';
import {
  Etiquette,
  LigneDefinition,
  Mono,
  Panneau,
  Recherche,
  Tableau,
  cx,
  type Colonne,
  type TonEtiquette,
} from '@/components/ui';
import { useStore } from '@/store/useStore';
import { SEUIL_ANOMALIE, SEUIL_VIGILANCE } from '@/lib/ai';
import { formaterDate, formaterNombre } from '@/lib/format';
import {
  MOTIFS_REFUS,
  type Carte,
  type Gravite,
  type MotifRefus,
  type StatutCarte,
} from '@/types';

const JOUR_MS = 86_400_000;

/** Fenêtre de renouvellement : une carte est signalée 90 jours avant son terme. */
const PREAVIS_RENOUVELLEMENT_JOURS = 90;

/* ------------------------------------------------------------------ */
/* Règles du moteur de détection                                        */
/* ------------------------------------------------------------------ */

interface RegleDetection {
  cle: string;
  intitule: string;
  /** Poids ajouté au score lorsque la règle se déclenche. */
  poids: number;
  /** Renseigné pour les règles à poids progressif. */
  progressif?: string;
  detecte: string;
}

/** Les neuf règles appliquées à chaque badgeage, telles qu'implémentées. */
const REGLES_BADGEAGE: RegleDetection[] = [
  {
    cle: 'horaire',
    intitule: 'Hors plage horaire habituelle',
    poids: 38,
    detecte:
      'Badgeage plus d’une heure avant le début ou après la fin de la plage horaire déclarée de l’employé (tolérance ±1 h).',
  },
  {
    cle: 'nuit',
    intitule: 'Plage nocturne',
    poids: 22,
    detecte:
      'Présentation de la carte entre 23 h et 5 h, créneau où le site ne fonctionne qu’en effectif réduit.',
  },
  {
    cle: 'weekend',
    intitule: 'Week-end',
    poids: 12,
    detecte:
      'Accès un samedi ou un dimanche, jours non ouvrés pour la très grande majorité des profils.',
  },
  {
    cle: 'frequence',
    intitule: 'Fréquence de badgeage anormale',
    poids: 26,
    progressif: 'jusqu’à 46',
    detecte:
      'Six badgeages ou plus sur la dernière heure, alors que l’usage courant en compte 1 à 3. Le poids croît de 5 points par badgeage supplémentaire.',
  },
  {
    cle: 'deplacement',
    intitule: 'Déplacement physiquement impossible',
    poids: 45,
    detecte:
      'Deux badgeages à moins de deux minutes d’intervalle dans deux bâtiments distincts : une même carte ne peut pas être aux deux endroits.',
  },
  {
    cle: 'refus',
    intitule: 'Refus consécutifs',
    poids: 30,
    progressif: 'jusqu’à 50',
    detecte:
      'Trois refus de droits ou plus, consécutifs, en moins de trente minutes — signature d’une carte perdue ou volée présentée de porte en porte. Le poids croît de 7 points par refus supplémentaire. Les refus déjà prononcés par l’IA sont exclus du décompte, pour éviter que la règle ne s’auto-entretienne.',
  },
  {
    cle: 'zoneSensible',
    intitule: 'Zone sensible hors horaires',
    poids: 18,
    detecte:
      'Zone de niveau 3 ou 4 sollicitée en dehors de sa plage d’ouverture déclarée.',
  },
  {
    cle: 'clonage',
    intitule: 'Compteur anti-clonage incohérent',
    poids: 48,
    detecte:
      'Compteur d’authentification de la puce supérieur au maximum atteignable depuis l’émission (8 présentations par jour, plancher à 60) : deux exemplaires incrémentent probablement le même compteur.',
  },
  {
    cle: 'premiere',
    intitule: 'Première présentation en zone sensible',
    poids: 20,
    detecte:
      'Zone de niveau 3 ou 4 jamais visitée par cette carte alors que son historique compte déjà au moins cinq badgeages.',
  },
];

/** Les quatre règles appliquées à chaque demande de paiement. */
const REGLES_PAIEMENT: RegleDetection[] = [
  {
    cle: 'panier',
    intitule: 'Montant hors du panier habituel',
    poids: 32,
    detecte:
      'Montant plus de trois fois supérieur au panier moyen de l’employé, calculé sur au moins trois paiements passés.',
  },
  {
    cle: 'cadence',
    intitule: 'Cadence de paiement anormale',
    poids: 28,
    detecte: 'Trois paiements ou plus sur la même carte en moins de dix minutes.',
  },
  {
    cle: 'horaireDepense',
    intitule: 'Dépense hors horaire de travail',
    poids: 22,
    detecte:
      'Paiement plus d’une heure avant la prise de poste ou plus de deux heures après sa fin.',
  },
  {
    cle: 'plafond',
    intitule: 'Consommation proche du plafond',
    poids: 16,
    detecte:
      'Le paiement porterait le cumul du jour au-delà de 90 % du plafond journalier de la carte.',
  },
];

const COLONNES_REGLES: Array<Colonne<RegleDetection>> = [
  {
    cle: 'intitule',
    entete: 'Règle',
    largeur: '17rem',
    valeurTri: (r) => r.intitule,
    rendu: (r) => <span className="font-medium text-text">{r.intitule}</span>,
  },
  {
    cle: 'poids',
    entete: 'Poids',
    aligne: 'droite',
    largeur: '7rem',
    valeurTri: (r) => r.poids,
    rendu: (r) => (
      <span className="block">
        <span className="font-medium tabular text-ai">+{r.poids}</span>
        {r.progressif && (
          <span className="block text-[0.6875rem] whitespace-nowrap text-text-dim">
            {r.progressif}
          </span>
        )}
      </span>
    ),
  },
  {
    cle: 'detecte',
    entete: 'Ce qu’elle détecte',
    rendu: (r) => <span className="text-text-muted">{r.detecte}</span>,
  },
];

/* ------------------------------------------------------------------ */
/* Référentiels d'affichage                                             */
/* ------------------------------------------------------------------ */

const GRAVITES: Gravite[] = ['CRITIQUE', 'ELEVEE', 'MOYENNE', 'FAIBLE'];

const LIBELLES_GRAVITE: Record<Gravite, string> = {
  CRITIQUE: 'Critique',
  ELEVEE: 'Élevée',
  MOYENNE: 'Moyenne',
  FAIBLE: 'Faible',
};

const COULEURS_GRAVITE: Record<Gravite, string> = {
  CRITIQUE: 'bg-danger',
  ELEVEE: 'bg-danger/70',
  MOYENNE: 'bg-warning',
  FAIBLE: 'bg-success',
};

const STATUTS_CARTE_INACTIFS: StatutCarte[] = ['SUSPENDUE', 'REVOQUEE', 'PERDUE'];

const LIBELLES_STATUT_CARTE: Record<StatutCarte, string> = {
  ACTIVE: 'Active',
  SUSPENDUE: 'Suspendue',
  REVOQUEE: 'Révoquée',
  PERDUE: 'Déclarée perdue',
};

const COULEURS_STATUT_CARTE: Record<StatutCarte, string> = {
  ACTIVE: 'bg-success',
  SUSPENDUE: 'bg-warning',
  REVOQUEE: 'bg-danger',
  PERDUE: 'bg-danger/70',
};

/* ------------------------------------------------------------------ */
/* Barre de répartition (helper local)                                  */
/* ------------------------------------------------------------------ */

function BarreStat({
  libelle,
  valeur,
  maximum,
  couleur,
}: {
  libelle: string;
  valeur: number;
  maximum: number;
  couleur: string;
}) {
  const part = maximum > 0 ? (valeur / maximum) * 100 : 0;

  return (
    <li className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 text-sm leading-snug text-text-muted">{libelle}</span>
        <span className="shrink-0 text-sm font-medium tabular text-text">
          {formaterNombre(valeur)}
        </span>
      </div>
      <div
        aria-hidden="true"
        className="h-1.5 overflow-hidden rounded-full bg-surface-3"
      >
        <div
          className={cx('h-full rounded-full', couleur)}
          style={{ width: `${valeur > 0 ? Math.max(3, part) : 0}%` }}
        />
      </div>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

export default function Securite() {
  const employes = useStore((etat) => etat.employes);
  const cartes = useStore((etat) => etat.cartes);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const alertes = useStore((etat) => etat.alertes);
  const journalAudit = useStore((etat) => etat.journalAudit);
  const verifierIntegrite = useStore((etat) => etat.verifierIntegrite);

  const [recherche, setRecherche] = useState('');

  // La vérification recalcule un HMAC par entrée : on ne la relance que
  // lorsque le journal change réellement.
  const integrite = useMemo(
    () => verifierIntegrite(),
    [verifierIntegrite, journalAudit],
  );

  const maintenant = Date.now();
  const joursAvantExpiration = (carte: Carte) =>
    Math.floor((new Date(carte.dateExpiration).getTime() - maintenant) / JOUR_MS);

  const nomPorteur = (carte: Carte) => {
    const employe = employes.find((e) => e.id === carte.employeId);
    return employe ? `${employe.prenom} ${employe.nom}` : 'Porteur inconnu';
  };

  const expirees = cartes.filter((c) => joursAvantExpiration(c) < 0).length;
  const aRenouveler = cartes.filter((c) => {
    const jours = joursAvantExpiration(c);
    return jours >= 0 && jours < PREAVIS_RENOUVELLEMENT_JOURS;
  }).length;

  const requete = recherche.trim().toLowerCase();
  const cartesFiltrees = requete
    ? cartes.filter((carte) => {
        const employe = employes.find((e) => e.id === carte.employeId);
        return [
          carte.uid,
          carte.empreinteCle,
          employe?.matricule ?? '',
          employe ? `${employe.prenom} ${employe.nom}` : '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(requete);
      })
    : cartes;

  /* ---------------------------------------------------------------- */
  /* Statistiques de sécurité                                          */
  /* ---------------------------------------------------------------- */

  const limite30j = maintenant - 30 * JOUR_MS;
  const accesRecents = accesJournal.filter(
    (a) => new Date(a.horodatage).getTime() >= limite30j,
  );
  const refusRecents = accesRecents.filter((a) => a.resultat === 'REFUSE');

  const refusParMotif = (Object.keys(MOTIFS_REFUS) as MotifRefus[])
    .map((motif) => ({
      motif,
      valeur: refusRecents.filter((a) => a.motifRefus === motif).length,
    }))
    .sort((a, b) => b.valeur - a.valeur);
  const maxRefus = Math.max(1, ...refusParMotif.map((r) => r.valeur));

  const alertesParGravite = GRAVITES.map((gravite) => ({
    gravite,
    valeur: alertes.filter((a) => a.gravite === gravite).length,
  }));
  const maxGravite = Math.max(1, ...alertesParGravite.map((a) => a.valeur));

  const cartesParStatut = STATUTS_CARTE_INACTIFS.map((statut) => ({
    statut,
    valeur: cartes.filter((c) => c.statut === statut).length,
  }));
  const maxStatut = Math.max(1, ...cartesParStatut.map((c) => c.valeur));
  const cartesActives = cartes.filter((c) => c.statut === 'ACTIVE').length;

  /* ---------------------------------------------------------------- */
  /* Colonnes du parc de clés                                          */
  /* ---------------------------------------------------------------- */

  const colonnesCles: Array<Colonne<Carte>> = [
    {
      cle: 'uid',
      entete: 'UID',
      largeur: '8rem',
      valeurTri: (c) => c.uid,
      rendu: (c) => <Mono className="text-text">{c.uid}</Mono>,
    },
    {
      cle: 'porteur',
      entete: 'Porteur',
      valeurTri: (c) => nomPorteur(c),
      rendu: (c) => {
        const employe = employes.find((e) => e.id === c.employeId);
        return (
          <span className="block min-w-0">
            <span className="block truncate text-text">{nomPorteur(c)}</span>
            {employe && (
              <Mono className="block truncate text-text-dim">{employe.matricule}</Mono>
            )}
          </span>
        );
      },
    },
    {
      cle: 'empreinte',
      entete: 'Empreinte de clé',
      valeurTri: (c) => c.empreinteCle,
      rendu: (c) => (
        <Mono titre={`Empreinte de clé ${c.empreinteCle}`} className="text-text-muted">
          {c.empreinteCle}
        </Mono>
      ),
    },
    {
      cle: 'emission',
      entete: 'Émission',
      aligne: 'droite',
      secondaire: true,
      largeur: '8rem',
      valeurTri: (c) => c.dateEmission,
      rendu: (c) => (
        <span className="tabular whitespace-nowrap text-text-muted">
          {formaterDate(c.dateEmission)}
        </span>
      ),
    },
    {
      cle: 'expiration',
      entete: 'Expiration',
      aligne: 'droite',
      largeur: '8rem',
      valeurTri: (c) => c.dateExpiration,
      rendu: (c) => (
        <span className="tabular whitespace-nowrap text-text">
          {formaterDate(c.dateExpiration)}
        </span>
      ),
    },
    {
      cle: 'compteur',
      entete: 'Compteur auth.',
      aligne: 'droite',
      secondaire: true,
      largeur: '9rem',
      valeurTri: (c) => c.compteurAuth,
      rendu: (c) => (
        <span className="tabular text-text-muted">{formaterNombre(c.compteurAuth)}</span>
      ),
    },
    {
      cle: 'renouvellement',
      entete: 'Renouvellement',
      largeur: '11rem',
      valeurTri: (c) => new Date(c.dateExpiration).getTime(),
      rendu: (c) => {
        const jours = joursAvantExpiration(c);
        if (jours < 0) {
          return (
            <Etiquette ton="danger" pastille>
              Expirée
            </Etiquette>
          );
        }
        if (jours < PREAVIS_RENOUVELLEMENT_JOURS) {
          return (
            <Etiquette ton="attention" pastille>
              À renouveler
            </Etiquette>
          );
        }
        return (
          <span className="text-xs tabular whitespace-nowrap text-text-dim">
            Valide · {formaterNombre(jours)} j
          </span>
        );
      },
    },
  ];

  const tonIntegrite: TonEtiquette = integrite.valide ? 'succes' : 'danger';

  return (
    <div className="flex flex-col gap-5">
      {/* ---------- Chiffrement et PKI ---------- */}
      <Panneau
        titre="Chiffrement et PKI"
        soustitre="Configuration cryptographique appliquée à la carte, au terminal et au journal"
        actions={
          <span className="hidden text-text-dim sm:inline-flex">
            <KeyRound className="size-5" aria-hidden="true" />
          </span>
        }
      >
        <dl>
          <LigneDefinition libelle="Chiffrement des données au repos">
            <Mono>AES-256-GCM</Mono>
          </LigneDefinition>
          <LigneDefinition libelle="Chiffrement du transport">
            <Mono>TLS 1.3</Mono>
          </LigneDefinition>
          <LigneDefinition libelle="Authentification carte / terminal">
            Défi-réponse <Mono>ISO 14443-4</Mono>
          </LigneDefinition>
          <LigneDefinition libelle="Scellement du journal d’audit">
            <Mono>HMAC-SHA256</Mono>
          </LigneDefinition>
          <LigneDefinition libelle="Autorité de certification">
            AC interne Smart Factory
          </LigneDefinition>
        </dl>

        <p className="mt-4 text-xs leading-relaxed text-text-dim">
          Ces mécanismes sont mis en œuvre par le backend et par le matériel — puce
          de la carte, lecteur RFID, module de sécurité. La console n’en affiche que
          la configuration : aucune clé privée, aucun secret de scellement ne réside
          ni ne transite côté navigateur.
        </p>
      </Panneau>

      {/* ---------- Empreintes de clés ---------- */}
      <Panneau
        titre="Empreintes de clés du parc"
        soustitre={`${formaterNombre(cartes.length)} cartes émises · ${formaterNombre(
          aRenouveler,
        )} à renouveler sous ${PREAVIS_RENOUVELLEMENT_JOURS} jours · ${formaterNombre(
          expirees,
        )} expirées`}
        actions={
          <Recherche
            valeur={recherche}
            onChange={setRecherche}
            label="Rechercher une carte par UID, porteur, matricule ou empreinte de clé"
            placeholder="UID, porteur, empreinte…"
            className="w-56 sm:w-72"
          />
        }
        sansPadding
      >
        <Tableau
          colonnes={colonnesCles}
          lignes={cartesFiltrees}
          cleLigne={(c) => c.id}
          legende="Parc de cartes : UID, porteur, empreinte de clé, dates d’émission et d’expiration, compteur d’authentification et état de renouvellement"
          triInitial={{ cle: 'renouvellement', sens: 'asc' }}
          parPage={12}
          videTitre="Aucune carte trouvée"
          videMessage="Aucune carte ne correspond à cette recherche. Essayez un UID, un nom de porteur ou un fragment d’empreinte."
        />
      </Panneau>

      {/* ---------- Moteur de détection ---------- */}
      <Panneau
        titre="Moteur de détection d’anomalies"
        soustitre="Score explicable de 0 à 100 calculé à chaque badgeage et à chaque paiement"
        actions={
          <span className="hidden text-ai sm:inline-flex">
            <Radar className="size-5" aria-hidden="true" />
          </span>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-border bg-surface-2 p-3">
            <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
              Seuil de vigilance
            </p>
            <p className="mt-1 text-2xl font-semibold tabular text-warning">
              {SEUIL_VIGILANCE}
              <span className="text-sm font-normal text-text-dim"> / 100</span>
            </p>
            <p className="mt-1 text-xs leading-relaxed text-text-dim">
              L’événement est signalé à l’exploitant et affiché en ambre, mais il
              n’est pas bloqué.
            </p>
          </div>
          <div className="rounded-lg border border-border bg-surface-2 p-3">
            <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
              Seuil d’anomalie
            </p>
            <p className="mt-1 text-2xl font-semibold tabular text-danger">
              {SEUIL_ANOMALIE}
              <span className="text-sm font-normal text-text-dim"> / 100</span>
            </p>
            <p className="mt-1 text-xs leading-relaxed text-text-dim">
              L’opération est refusée, une alerte est levée et le refus est scellé
              dans la piste d’audit.
            </p>
          </div>
        </div>

        {/* Échelle du score : trois segments, seuils positionnés à l'échelle. */}
        <div className="mt-5">
          <div aria-hidden="true" className="flex h-3 overflow-hidden rounded-full">
            <div className="bg-success" style={{ width: `${SEUIL_VIGILANCE}%` }} />
            <div
              className="bg-warning"
              style={{ width: `${SEUIL_ANOMALIE - SEUIL_VIGILANCE}%` }}
            />
            <div className="bg-danger" style={{ width: `${100 - SEUIL_ANOMALIE}%` }} />
          </div>

          <div aria-hidden="true" className="relative mt-1 h-5">
            <span className="absolute left-0 text-xs tabular text-text-dim">0</span>
            <span
              className="absolute -translate-x-1/2 text-xs font-medium tabular text-warning"
              style={{ left: `${SEUIL_VIGILANCE}%` }}
            >
              {SEUIL_VIGILANCE}
            </span>
            <span
              className="absolute -translate-x-1/2 text-xs font-medium tabular text-danger"
              style={{ left: `${SEUIL_ANOMALIE}%` }}
            >
              {SEUIL_ANOMALIE}
            </span>
            <span className="absolute right-0 text-xs tabular text-text-dim">100</span>
          </div>

          <div className="mt-2 flex flex-wrap gap-2">
            <Etiquette ton="succes" pastille>
              0 – {SEUIL_VIGILANCE - 1} · normal
            </Etiquette>
            <Etiquette ton="attention" pastille>
              {SEUIL_VIGILANCE} – {SEUIL_ANOMALIE - 1} · à surveiller
            </Etiquette>
            <Etiquette ton="danger" pastille>
              {SEUIL_ANOMALIE} – 100 · anomalie, opération refusée
            </Etiquette>
          </div>
        </div>

        <p className="mt-5 text-sm leading-relaxed text-text-muted">
          Chaque règle qui se déclenche ajoute son poids au score et une phrase à la
          liste des facteurs : l’alerte reste explicable, jamais un verdict opaque.
          Le total est plafonné à 100, et le type d’alerte retenu est celui de la
          règle au poids le plus fort parmi celles qui se sont déclenchées. Au-delà
          de {SEUIL_ANOMALIE}, l’opération est refusée quand bien même les droits
          statiques de la carte seraient conformes.
        </p>

        <h3 className="mt-6 text-xs font-semibold tracking-wide text-text-muted uppercase">
          Règles appliquées au badgeage
        </h3>
        <div className="mt-2 -mx-4 sm:-mx-5">
          <Tableau
            colonnes={COLONNES_REGLES}
            lignes={REGLES_BADGEAGE}
            cleLigne={(r) => r.cle}
            legende="Règles de détection appliquées à chaque badgeage : intitulé, poids ajouté au score et signal détecté"
            parPage={0}
          />
        </div>

        <h3 className="mt-6 text-xs font-semibold tracking-wide text-text-muted uppercase">
          Règles appliquées aux paiements
        </h3>
        <div className="mt-2 -mx-4 sm:-mx-5">
          <Tableau
            colonnes={COLONNES_REGLES}
            lignes={REGLES_PAIEMENT}
            cleLigne={(r) => r.cle}
            legende="Règles de détection appliquées à chaque paiement : intitulé, poids ajouté au score et signal détecté"
            parPage={0}
          />
        </div>
      </Panneau>

      {/* ---------- Journal d'audit ---------- */}
      <Panneau
        titre="Journal d’audit"
        soustitre="Piste d’audit chaînée, vérifiable de bout en bout"
        actions={
          <Link
            to="/audit"
            className={cx(
              'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm',
              'border border-border-strong bg-surface-2 text-text',
              'transition-colors duration-150 hover:border-border-hover hover:bg-surface-3',
            )}
          >
            Ouvrir le journal
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        }
      >
        <dl>
          <LigneDefinition libelle="Entrées scellées">
            <span className="tabular">{formaterNombre(journalAudit.length)}</span>
          </LigneDefinition>
          <LigneDefinition libelle="Algorithme de scellement">
            <Mono>HMAC-SHA256</Mono>
          </LigneDefinition>
          <LigneDefinition libelle="Chaînage">
            Chaque entrée scelle son contenu et le sceau de la précédente
          </LigneDefinition>
          <LigneDefinition libelle="État de la chaîne">
            <Etiquette ton={tonIntegrite} pastille>
              {integrite.valide ? 'Chaîne intègre' : 'Altération détectée'}
            </Etiquette>
          </LigneDefinition>
          <LigneDefinition libelle="Entrées vérifiées">
            <span className="tabular">{formaterNombre(integrite.entreesVerifiees)}</span>
          </LigneDefinition>
          {integrite.premiereEntreeInvalide !== null && (
            <LigneDefinition libelle="Première entrée invalide">
              <span className="tabular text-danger">
                n° {formaterNombre(integrite.premiereEntreeInvalide)}
              </span>
            </LigneDefinition>
          )}
        </dl>

        <p
          className={cx(
            'mt-4 flex items-start gap-2 text-xs leading-relaxed',
            integrite.valide ? 'text-text-dim' : 'text-danger',
          )}
        >
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{integrite.message}</span>
        </p>
      </Panneau>

      {/* ---------- Statistiques ---------- */}
      <Panneau
        titre="Statistiques de sécurité"
        soustitre="Refus d’accès des 30 derniers jours, file d’alertes et état du parc de cartes"
      >
        <div className="grid gap-6 lg:grid-cols-3">
          <section aria-labelledby="stat-refus">
            <h3
              id="stat-refus"
              className="text-xs font-semibold tracking-wide text-text-muted uppercase"
            >
              Accès refusés · 30 jours
            </h3>
            <p className="mt-1 text-sm text-text-dim">
              <span className="font-medium tabular text-text">
                {formaterNombre(refusRecents.length)}
              </span>{' '}
              refus sur {formaterNombre(accesRecents.length)} présentations
            </p>
            <ul className="mt-3 flex flex-col gap-3">
              {refusParMotif.map(({ motif, valeur }) => (
                <BarreStat
                  key={motif}
                  libelle={MOTIFS_REFUS[motif]}
                  valeur={valeur}
                  maximum={maxRefus}
                  couleur={motif === 'ANOMALIE_IA' ? 'bg-ai' : 'bg-danger'}
                />
              ))}
            </ul>
          </section>

          <section aria-labelledby="stat-alertes">
            <h3
              id="stat-alertes"
              className="text-xs font-semibold tracking-wide text-text-muted uppercase"
            >
              Alertes par gravité
            </h3>
            <p className="mt-1 text-sm text-text-dim">
              <span className="font-medium tabular text-text">
                {formaterNombre(alertes.length)}
              </span>{' '}
              alertes levées depuis la mise en service
            </p>
            <ul className="mt-3 flex flex-col gap-3">
              {alertesParGravite.map(({ gravite, valeur }) => (
                <BarreStat
                  key={gravite}
                  libelle={LIBELLES_GRAVITE[gravite]}
                  valeur={valeur}
                  maximum={maxGravite}
                  couleur={COULEURS_GRAVITE[gravite]}
                />
              ))}
            </ul>
          </section>

          <section aria-labelledby="stat-cartes">
            <h3
              id="stat-cartes"
              className="text-xs font-semibold tracking-wide text-text-muted uppercase"
            >
              Cartes non actives
            </h3>
            <p className="mt-1 text-sm text-text-dim">
              <span className="font-medium tabular text-text">
                {formaterNombre(cartesActives)}
              </span>{' '}
              cartes actives sur {formaterNombre(cartes.length)} émises
            </p>
            <ul className="mt-3 flex flex-col gap-3">
              {cartesParStatut.map(({ statut, valeur }) => (
                <BarreStat
                  key={statut}
                  libelle={LIBELLES_STATUT_CARTE[statut]}
                  valeur={valeur}
                  maximum={maxStatut}
                  couleur={COULEURS_STATUT_CARTE[statut]}
                />
              ))}
            </ul>
            <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-text-dim">
              <CreditCard className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                Une carte non active est refusée dès le contrôle des droits statiques,
                sans consommer d’analyse comportementale.
              </span>
            </p>
          </section>
        </div>
      </Panneau>
    </div>
  );
}
