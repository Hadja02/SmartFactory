/**
 * Simulateur de terminal — écran de démonstration du projet.
 *
 * Rejoue de bout en bout le scénario « badgeage suspect » du document de
 * conception : présentation de la carte au lecteur, contrôle des droits
 * statiques, interrogation du moteur IA, scellement de l'événement dans le
 * journal d'audit, notification de l'administrateur sécurité.
 *
 * La colonne de droite affiche la trace pas à pas renvoyée par le store :
 * chaque ligne correspond à un message du diagramme de séquence.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowUpRight,
  Banknote,
  Check,
  ChevronRight,
  CircleCheck,
  CircleX,
  Clock,
  Info,
  ScanLine,
  ShieldAlert,
  Sparkles,
  Trash2,
  TriangleAlert,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  Avatar,
  Bouton,
  Champ,
  EtatVide,
  Etiquette,
  JaugeScore,
  LigneDefinition,
  Liste,
  Mono,
  NiveauZone,
  Onglets,
  Panneau,
  Saisie,
  cx,
  type TonEtiquette,
} from '@/components/ui';
import { useStore, type EtapeTrace } from '@/store/useStore';
import { useApi, type ConfigTerminal } from '@/store/useApi';
import { LECTEURS_API, TERMINAUX_API, TERMINAUX_MONETIQUE } from '@/lib/api';
import { cleMaitreValide } from '@/lib/anticlonage';
import {
  badgerViaApi,
  payerViaApi,
  pointerViaApi,
  rechargerViaApi,
  type ResultatApi,
} from '@/lib/terminalApi';
import {
  MOTIFS_REFUS,
  MOTIFS_REFUS_TRANSACTION,
  NIVEAUX_SECURITE,
  POINTS_VENTE,
  TYPES_ALERTE,
  type AccesJournal,
  type AlerteIA,
  type Carte,
  type Employe,
  type Gravite,
  type NiveauSecurite,
  type PointVente,
  type SensPassage,
  type StatutCarte,
  type ZoneAcces,
} from '@/types';
import { SEUIL_ANOMALIE, SEUIL_VIGILANCE, analyserBadgeage } from '@/lib/ai';
import { evaluerDroitsAcces } from '@/lib/rules';
import {
  formaterDateHeure,
  formaterMontant,
  formaterNombre,
  heureEnMinutes,
  initiales,
  minutesDepuisMinuit,
} from '@/lib/format';

/* ------------------------------------------------------------------ */
/* Référentiels locaux                                                  */
/* ------------------------------------------------------------------ */

type ModeTerminal = 'ACCES' | 'PAIEMENT';
type CleHorodatage = 'MAINTENANT' | 'NUIT' | 'WEEKEND' | 'HORS_HORAIRE';

/**
 * Où part l'opération : dans le moteur local, ou sur le serveur.
 *
 * La simulation reste indispensable — elle seule fait tourner le moteur
 * de détection et couvre les dix zones de la maquette. L'exécution
 * distante, elle, éprouve ce que le backend applique réellement :
 * défi-réponse anti-clonage, authentification du terminal, contraintes
 * de la base.
 */
type CibleOperation = 'LOCAL' | 'API';

const ONGLETS_TERMINAL: Array<{ cle: ModeTerminal; libelle: string }> = [
  { cle: 'ACCES', libelle: 'Lecteur d’accès' },
  { cle: 'PAIEMENT', libelle: 'Terminal de paiement' },
];

const ONGLETS_CIBLE: Array<{ cle: CibleOperation; libelle: string }> = [
  { cle: 'LOCAL', libelle: 'Simulation locale' },
  { cle: 'API', libelle: 'Serveur réel' },
];

/** Cartes du jeu de développement, proposées en raccourci de saisie. */
const UID_SEED = ['04A1B2C3D4', '04A1B2C3D5', '04A1B2C3D6', '04A1B2C3D7'];

/** Opérations monétiques : le débit et les crédits n'empruntent pas la même route. */
type TypeOperationApi = 'paiement' | 'rechargement' | 'remboursement';

const OPTIONS_HORODATAGE: Array<{ cle: CleHorodatage; libelle: string }> = [
  { cle: 'MAINTENANT', libelle: 'Maintenant' },
  { cle: 'NUIT', libelle: 'Cette nuit à 02 h 30' },
  { cle: 'WEEKEND', libelle: 'Ce week-end à 14 h' },
  { cle: 'HORS_HORAIRE', libelle: 'Hors horaires de la zone (23 h 30)' },
];

const ORDRE_STATUT_CARTE: StatutCarte[] = ['ACTIVE', 'SUSPENDUE', 'REVOQUEE', 'PERDUE'];

const GROUPES_STATUT_CARTE: Record<StatutCarte, string> = {
  ACTIVE: 'Cartes actives',
  SUSPENDUE: 'Cartes suspendues',
  REVOQUEE: 'Cartes révoquées',
  PERDUE: 'Cartes déclarées perdues',
};

const LIBELLES_STATUT_CARTE: Record<StatutCarte, string> = {
  ACTIVE: 'active',
  SUSPENDUE: 'suspendue',
  REVOQUEE: 'révoquée',
  PERDUE: 'déclarée perdue',
};

const TONS_STATUT_CARTE: Record<StatutCarte, TonEtiquette> = {
  ACTIVE: 'succes',
  SUSPENDUE: 'attention',
  REVOQUEE: 'danger',
  PERDUE: 'danger',
};

const TONS_GRAVITE: Record<Gravite, TonEtiquette> = {
  FAIBLE: 'info',
  MOYENNE: 'attention',
  ELEVEE: 'danger',
  CRITIQUE: 'danger',
};

const LIBELLES_GRAVITE: Record<Gravite, string> = {
  FAIBLE: 'faible',
  MOYENNE: 'moyenne',
  ELEVEE: 'élevée',
  CRITIQUE: 'critique',
};

/** Libellé d'achat proposé par défaut pour chaque point de vente. */
const LIBELLES_ACHAT: Record<PointVente, string> = {
  CANTINE: 'Menu du jour',
  DISTRIBUTEUR: 'Boisson fraîche',
  BOUTIQUE: 'Équipement de protection',
  GUICHET: 'Rechargement du porte-monnaie',
};

const MONTANTS_RAPIDES = [500, 1500, 5000, 25000];

/** Apparence de la pastille de chronologie, par statut d'étape. */
const APPARENCE_ETAPE: Record<
  EtapeTrace['statut'],
  { icone: LucideIcon; classes: string; mot: string }
> = {
  ok: {
    icone: Check,
    classes: 'border-success/40 bg-success-soft text-success',
    mot: 'Étape validée',
  },
  refus: {
    icone: X,
    classes: 'border-danger/40 bg-danger-soft text-danger',
    mot: 'Étape en refus',
  },
  alerte: {
    icone: TriangleAlert,
    classes: 'border-ai/40 bg-ai-soft text-ai',
    mot: 'Anomalie signalée',
  },
  info: {
    icone: Info,
    classes: 'border-border-strong bg-surface-3 text-text-dim',
    mot: 'Information',
  },
};

/* ------------------------------------------------------------------ */
/* Horodatage simulé                                                    */
/* ------------------------------------------------------------------ */

/**
 * Construit la date correspondant au choix d'horodatage.
 *
 * C'est ce réglage qui permet de déclencher les règles horaires du moteur
 * IA sans attendre la nuit. On retient toujours la dernière occurrence
 * *écoulée* : le journal d'accès ne doit jamais contenir d'événement daté
 * dans le futur.
 */
function construireHorodatage(cle: CleHorodatage, reference: Date = new Date()): Date {
  if (cle === 'MAINTENANT') return reference;

  const date = new Date(reference);

  if (cle === 'WEEKEND') {
    date.setHours(14, 0, 0, 0);
    while (
      date.getTime() > reference.getTime() ||
      (date.getDay() !== 0 && date.getDay() !== 6)
    ) {
      date.setDate(date.getDate() - 1);
    }
    return date;
  }

  const [heures, minutes] = cle === 'NUIT' ? [2, 30] : [23, 30];
  date.setHours(heures, minutes, 0, 0);
  if (date.getTime() > reference.getTime()) date.setDate(date.getDate() - 1);
  return date;
}

/** Vrai si la zone est ouverte à cet instant précis. */
function zoneOuverte(zone: ZoneAcces, date: Date): boolean {
  const minute = minutesDepuisMinuit(date);
  return (
    minute >= heureEnMinutes(zone.ouvertureDebut) &&
    minute <= heureEnMinutes(zone.ouvertureFin)
  );
}

/* ------------------------------------------------------------------ */
/* Scénarios de démonstration                                           */
/* ------------------------------------------------------------------ */

type ReglageScenario =
  | { mode: 'ACCES'; uid: string; zoneId: string; sens: SensPassage; quand: CleHorodatage }
  | { mode: 'PAIEMENT'; uid: string; pointVente: PointVente; montant: number; libelle: string };

interface Scenario {
  cle: string;
  titre: string;
  explication: string;
  /** `null` quand le jeu de données ne permet pas de jouer le scénario. */
  reglage: ReglageScenario | null;
}

/**
 * Choisit, dans les données courantes, la combinaison carte/zone qui
 * illustre chaque scénario.
 *
 * Les deux premiers scénarios rejouent les règles pures (`evaluerDroitsAcces`
 * puis `analyserBadgeage`) avant de se figer : c'est le seul moyen de
 * garantir qu'un « badgeage nominal » se termine bien par une autorisation,
 * quelles que soient l'heure de la démonstration et l'usure des cartes.
 */
function construireScenarios(
  cartes: Carte[],
  employes: Employe[],
  zones: ZoneAcces[],
  accesJournal: AccesJournal[],
): Scenario[] {
  const maintenant = new Date();
  const nuit = construireHorodatage('NUIT', maintenant);
  const porteurDe = (carte: Carte) =>
    employes.find((employe) => employe.id === carte.employeId) ?? null;

  // Historique par carte, tel que le store le transmet au moteur IA.
  const historiques = new Map<string, AccesJournal[]>();
  const historiqueDe = (uid: string) => {
    const connu = historiques.get(uid);
    if (connu) return connu;
    const calcule = accesJournal.filter((acces) => acces.carteUid === uid).slice(0, 20);
    historiques.set(uid, calcule);
    return calcule;
  };

  // Cartes réellement présentables : statut, porteur et date d'expiration.
  const valides = cartes.filter((carte) => {
    const porteur = porteurDe(carte);
    return (
      carte.statut === 'ACTIVE' &&
      porteur !== null &&
      porteur.statut === 'ACTIF' &&
      new Date(carte.dateExpiration).getTime() > maintenant.getTime()
    );
  });

  const badgeage = (carte: Carte, zone: ZoneAcces, quand: CleHorodatage): ReglageScenario => ({
    mode: 'ACCES',
    uid: carte.uid,
    zoneId: zone.id,
    sens: 'ENTREE',
    quand,
  });

  /* 1 — Badgeage nominal : on privilégie la zone la plus sensible qui
        passe réellement tous les contrôles, score IA compris. */
  let nominal: ReglageScenario | null = null;
  let nominalRepli: ReglageScenario | null = null;
  let zoneNominale: ZoneAcces | null = null;
  for (const zone of [...zones].sort((a, b) => b.niveauSecurite - a.niveauSecurite)) {
    if (!zoneOuverte(zone, maintenant)) continue;
    for (const carte of valides) {
      const porteur = porteurDe(carte);
      if (!porteur) continue;
      if (!evaluerDroitsAcces(carte, porteur, zone, maintenant).autorise) continue;

      const analyse = analyserBadgeage({
        employe: porteur,
        carte,
        zone,
        horodatage: maintenant,
        historique: historiqueDe(carte.uid),
        zones,
      });
      if (analyse.score < SEUIL_VIGILANCE) {
        nominal = badgeage(carte, zone, 'MAINTENANT');
        zoneNominale = zone;
        break;
      }
      if (!nominalRepli && analyse.score < SEUIL_ANOMALIE) {
        nominalRepli = badgeage(carte, zone, 'MAINTENANT');
        if (!zoneNominale) zoneNominale = zone;
      }
    }
    if (nominal) break;
  }
  const reglageNominal = nominal ?? nominalRepli;

  /* 2 — Badgeage nocturne en zone sensible : le scénario du diagramme de
        séquence. On préfère une zone ouverte à 2 h 30, pour que le moteur
        IA soit réellement interrogé ; à défaut, c'est le contrôle horaire
        de la zone qui tranchera. */
  let nocturne: ReglageScenario | null = null;
  let nocturneRepli: ReglageScenario | null = null;
  let zoneNocturne: ZoneAcces | null = null;
  for (const zone of zones.filter((z) => z.niveauSecurite >= 3)) {
    for (const carte of valides) {
      const porteur = porteurDe(carte);
      if (!porteur) continue;
      if (carte.niveauHabilitation < zone.niveauSecurite) continue;
      if (!zone.servicesAutorises.includes(porteur.service)) continue;

      if (zoneOuverte(zone, nuit)) {
        nocturne = badgeage(carte, zone, 'NUIT');
        zoneNocturne = zone;
        break;
      }
      if (!nocturneRepli) {
        nocturneRepli = badgeage(carte, zone, 'NUIT');
        zoneNocturne = zone;
      }
    }
    if (nocturne) break;
  }
  const reglageNocturne = nocturne ?? nocturneRepli;

  /* 3 — Carte dont le statut interdit tout passage. */
  const bloquee =
    cartes.find((carte) => carte.statut === 'REVOQUEE') ??
    cartes.find((carte) => carte.statut === 'SUSPENDUE') ??
    cartes.find((carte) => carte.statut === 'PERDUE') ??
    null;
  const zoneBanale =
    [...zones]
      .sort((a, b) => a.niveauSecurite - b.niveauSecurite)
      .find((zone) => zoneOuverte(zone, maintenant)) ??
    zones[0] ??
    null;

  /* 4 — Service absent de la liste des services autorisés. L'habilitation
        doit suffire, sinon c'est elle qui bloquerait en premier. */
  let serviceInterdit: ReglageScenario | null = null;
  let contexteService: { zone: ZoneAcces; porteur: Employe } | null = null;
  for (const zone of zones
    .filter((z) => z.niveauSecurite > 1)
    .sort(
      (a, b) => Number(zoneOuverte(b, maintenant)) - Number(zoneOuverte(a, maintenant)),
    )) {
    for (const carte of valides) {
      const porteur = porteurDe(carte);
      if (!porteur) continue;
      if (carte.niveauHabilitation < zone.niveauSecurite) continue;
      if (zone.servicesAutorises.includes(porteur.service)) continue;
      serviceInterdit = badgeage(carte, zone, 'MAINTENANT');
      contexteService = { zone, porteur };
      break;
    }
    if (serviceInterdit) break;
  }

  /* 5 — Habilitation de la carte inférieure au niveau de la zone. */
  let habilitationFaible: ReglageScenario | null = null;
  let contexteHabilitation: { zone: ZoneAcces; carte: Carte } | null = null;
  for (const zone of [...zones].sort((a, b) => b.niveauSecurite - a.niveauSecurite)) {
    const carte = valides.find((c) => c.niveauHabilitation < zone.niveauSecurite);
    if (carte) {
      habilitationFaible = badgeage(carte, zone, 'MAINTENANT');
      contexteHabilitation = { zone, carte };
      break;
    }
  }

  /* 6 — Paiement supérieur au solde du porte-monnaie. */
  const cartePaiement = [...valides].sort((a, b) => a.solde - b.solde)[0] ?? null;
  const montantExcessif = cartePaiement
    ? Math.round((cartePaiement.solde + 5000) / 500) * 500
    : 0;

  return [
    {
      cle: 'nominal',
      titre: 'Badgeage nominal',
      explication: zoneNominale
        ? `Carte conforme présentée à ${zoneNominale.nom} : droits vérifiés, score sous le seuil, tourniquet ouvert.`
        : 'Droits conformes et score d’anomalie sous le seuil : le passage doit être accordé.',
      reglage: reglageNominal,
    },
    {
      cle: 'nocturne',
      titre: 'Badgeage nocturne en zone sensible',
      explication:
        zoneNocturne && zoneOuverte(zoneNocturne, nuit)
          ? `Carte valide à 2 h 30 sur ${zoneNocturne.nom} (niveau ${zoneNocturne.niveauSecurite}) : le moteur IA doit lever une alerte de badgeage hors horaire.`
          : `Carte valide à 2 h 30 sur ${zoneNocturne?.nom ?? 'une zone sensible'} : zone fermée, les droits refusent le passage avant l’analyse comportementale.`,
      reglage: reglageNocturne,
    },
    {
      cle: 'bloquee',
      titre: bloquee ? `Carte ${LIBELLES_STATUT_CARTE[bloquee.statut]}` : 'Carte révoquée',
      explication: bloquee
        ? `Carte au statut ${bloquee.statut} : refus immédiat, le moteur IA n’est même pas sollicité.`
        : 'Statut de carte non actif : refus immédiat sur les droits.',
      reglage: bloquee && zoneBanale ? badgeage(bloquee, zoneBanale, 'MAINTENANT') : null,
    },
    {
      cle: 'service',
      titre: 'Zone interdite au service',
      explication: contexteService
        ? `Service « ${contexteService.porteur.service} » absent des services autorisés de ${contexteService.zone.nom} : refus sur les droits de zone.`
        : 'Le service du porteur ne figure pas dans les services autorisés de la zone.',
      reglage: serviceInterdit,
    },
    {
      cle: 'habilitation',
      titre: 'Habilitation insuffisante',
      explication: contexteHabilitation
        ? `Habilitation de niveau ${contexteHabilitation.carte.niveauHabilitation} présentée à ${contexteHabilitation.zone.nom}, classée niveau ${contexteHabilitation.zone.niveauSecurite}.`
        : 'Niveau d’habilitation de la carte inférieur au niveau de sécurité de la zone.',
      reglage: habilitationFaible,
    },
    {
      cle: 'paiement',
      titre: 'Paiement au-delà du solde',
      explication: cartePaiement
        ? `Débit de ${formaterMontant(montantExcessif)} demandé sur un porte-monnaie de ${formaterMontant(cartePaiement.solde)} : refus pour solde insuffisant.`
        : 'Montant supérieur au solde du porte-monnaie : refus pour solde insuffisant.',
      reglage: cartePaiement
        ? {
            mode: 'PAIEMENT',
            uid: cartePaiement.uid,
            pointVente: 'BOUTIQUE',
            montant: montantExcessif,
            libelle: LIBELLES_ACHAT.BOUTIQUE,
          }
        : null,
    },
  ];
}

/* ------------------------------------------------------------------ */
/* Opération jouée par le terminal                                      */
/* ------------------------------------------------------------------ */

interface Operation {
  id: string;
  reference: string;
  mode: ModeTerminal;
  succes: boolean;
  /** Verdict affiché en bandeau, tel qu'il apparaît sur le terminal. */
  verdict: string;
  /** Motif de refus en clair, ou conséquence de l'acceptation. */
  detail: string;
  uid: string;
  porteur: string;
  cible: string;
  horodatage: string;
  score: number;
  facteurs: string[];
  /** Faux quand les droits ont tranché avant l'appel au moteur IA. */
  analyseExecutee: boolean;
  /** Vrai quand l'opération a été exécutée par le serveur, pas simulée. */
  distante: boolean;
  etapes: EtapeTrace[];
  alerte: AlerteIA | null;
}

/** Vrai si l'utilisateur a demandé la réduction des animations. */
function animationsReduites(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/* ------------------------------------------------------------------ */
/* Formulaire de l'exécution distante                                   */
/* ------------------------------------------------------------------ */

interface ProprietesFormulaireApi {
  mode: ModeTerminal;
  uid: string;
  onUid: (valeur: string) => void;
  sens: SensPassage;
  onSens: (valeur: SensPassage) => void;
  type: TypeOperationApi;
  onType: (valeur: TypeOperationApi) => void;
  montant: string;
  onMontant: (valeur: string) => void;
  erreurMontant?: string;
  motifCredit: string;
  onMotifCredit: (valeur: string) => void;
  config: ConfigTerminal;
  onConfig: (patch: Partial<ConfigTerminal>) => void;
}

/**
 * Paramètres d'une opération réelle.
 *
 * Deux secrets y figurent, et c'est assumé : cet écran ne pilote pas un
 * lecteur, il *joue* le lecteur et la carte. La clé d'API authentifie le
 * terminal auprès du serveur, la clé maître dérive la clé diversifiée de
 * la carte. Sur une installation réelle, la première vit dans la
 * configuration du lecteur et la seconde dans son module de sécurité —
 * jamais dans un navigateur. Même compromis, explicite, que
 * `carte/simulateur.py`.
 *
 * La zone n'est plus saisissable : le serveur la lit sur l'inscription
 * du terminal. Et la liste des terminaux se restreint à ceux dont le
 * type porte l'opération — un lecteur de porte n'encaisse pas.
 */
function FormulaireApi({
  mode,
  uid,
  onUid,
  sens,
  onSens,
  type,
  onType,
  montant,
  onMontant,
  erreurMontant,
  motifCredit,
  onMotifCredit,
  config,
  onConfig,
}: ProprietesFormulaireApi) {
  const terminauxDisponibles = mode === 'ACCES' ? LECTEURS_API : TERMINAUX_MONETIQUE;
  const terminalCourant = TERMINAUX_API.find((t) => t.id === config.terminalId);
  const estCredit = mode === 'PAIEMENT' && type !== 'paiement';
  return (
    <>
      <Champ
        label="UID de la carte"
        obligatoire
        aide="UID tel qu'enregistré en base. Le jeu de données de développement en crée quatre."
      >
        {(proprietes) => (
          <>
            <Saisie
              {...proprietes}
              type="text"
              value={uid}
              onChange={(evenement) => onUid(evenement.target.value.toUpperCase())}
              placeholder="04A1B2C3D4"
              className="font-mono"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {UID_SEED.map((valeur) => (
                <Bouton
                  key={valeur}
                  taille="sm"
                  aria-pressed={uid === valeur}
                  onClick={() => onUid(valeur)}
                  className={cx(uid === valeur && 'border-accent/50 bg-accent-soft text-accent')}
                >
                  <Mono className="text-xs">{valeur}</Mono>
                </Bouton>
              ))}
            </div>
          </>
        )}
      </Champ>

      {mode === 'ACCES' ? (
        <>
          <div className="rounded-lg border border-border bg-surface-2 p-3">
            <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
              Zone desservie
            </p>
            <p className="mt-1 text-sm text-text">
              {terminalCourant?.zone ?? 'Terminal sans zone fixe'}
            </p>
            <p className="mt-1 text-xs text-text-dim">
              Imposée par l’inscription du lecteur en base, plus saisissable : un
              terminal d’atelier pouvait autrefois journaliser un passage en salle
              serveurs.
            </p>
          </div>

          <Champ label="Sens du passage">
            {(proprietes) => (
              <Liste
                {...proprietes}
                value={sens}
                onChange={(evenement) => onSens(evenement.target.value as SensPassage)}
              >
                <option value="ENTREE">Entrée</option>
                <option value="SORTIE">Sortie</option>
              </Liste>
            )}
          </Champ>
        </>
      ) : (
        <>
          <Champ
            label="Type d’opération"
            obligatoire
            aide={
              estCredit
                ? 'Créditer passe par une route distincte, qui exige en plus un compte d’encadrement connecté.'
                : 'Débit depuis un terminal de paiement, avec preuve anti-clonage de la carte.'
            }
          >
            {(proprietes) => (
              <Liste
                {...proprietes}
                value={type}
                onChange={(evenement) => onType(evenement.target.value as TypeOperationApi)}
              >
                <option value="paiement">Paiement (débit)</option>
                <option value="rechargement">Rechargement (crédit)</option>
                <option value="remboursement">Remboursement (crédit)</option>
              </Liste>
            )}
          </Champ>

          <Champ
            label="Montant"
            obligatoire
            erreur={erreurMontant}
            aide="Deux décimales au plus : le serveur attend un NUMERIC(10,2), pas un flottant."
          >
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                placeholder="1500.00"
                value={montant}
                onChange={(evenement) => onMontant(evenement.target.value)}
              />
            )}
          </Champ>

          {estCredit && (
            <Champ
              label="Motif du crédit"
              obligatoire
              aide="Journalisé nominativement dans la piste d’audit, sous l’action credit_carte."
            >
              {(proprietes) => (
                <Saisie
                  {...proprietes}
                  type="text"
                  placeholder="Rechargement au guichet"
                  value={motifCredit}
                  onChange={(evenement) => onMotifCredit(evenement.target.value)}
                />
              )}
            </Champ>
          )}
        </>
      )}

      <div className="rounded-lg border border-border bg-surface-2 p-3">
        <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
          Identité du terminal
        </p>
        <p className="mt-1 text-xs text-text-dim">
          Secrets détenus par le lecteur, saisis ici parce que cet écran en tient le rôle.
          Ils restent dans l’onglet et ne sont jamais journalisés.
        </p>

        <div className="mt-3 flex flex-col gap-3">
          <Champ label="Terminal émetteur" obligatoire>
            {(proprietes) => (
              <Liste
                {...proprietes}
                value={config.terminalId}
                onChange={(evenement) => onConfig({ terminalId: evenement.target.value })}
              >
                {terminauxDisponibles.map((terminal) => (
                  <option key={terminal.id} value={terminal.id}>
                    {terminal.id} — {terminal.zone ?? 'sans zone fixe'}
                  </option>
                ))}
              </Liste>
            )}
          </Champ>

          <Champ label="Clé d’API du terminal" obligatoire>
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="password"
                autoComplete="off"
                placeholder="clé partagée du lecteur"
                value={config.cleApi}
                onChange={(evenement) => onConfig({ cleApi: evenement.target.value })}
              />
            )}
          </Champ>

          {!estCredit && (
            <Champ
              label="Clé maître anti-clonage"
              obligatoire
              aide="Même valeur que ANTI_CLONAGE_CLE_MAITRE_HEX côté serveur — 64 caractères hexadécimaux. Le débit l’exige désormais autant que le badgeage."
              erreur={
                config.cleMaitre && !cleMaitreValide(config.cleMaitre)
                  ? 'Attendu : 32 octets en hexadécimal, soit 64 caractères.'
                  : undefined
              }
            >
              {(proprietes) => (
                <Saisie
                  {...proprietes}
                  type="password"
                  autoComplete="off"
                  placeholder="64 caractères hexadécimaux"
                  value={config.cleMaitre}
                  onChange={(evenement) => onConfig({ cleMaitre: evenement.target.value.trim() })}
                />
              )}
            </Champ>
          )}
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

export default function Terminal() {
  const cartes = useStore((etat) => etat.cartes);
  const employes = useStore((etat) => etat.employes);
  const zones = useStore((etat) => etat.zones);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const transactions = useStore((etat) => etat.transactions);
  const simulerBadgeage = useStore((etat) => etat.simulerBadgeage);
  const simulerPaiement = useStore((etat) => etat.simulerPaiement);
  const pousserToast = useStore((etat) => etat.pousserToast);

  const configTerminal = useApi((etat) => etat.configTerminal);
  const majConfigTerminal = useApi((etat) => etat.majConfigTerminal);
  const connecteApi = useApi((etat) => etat.jeton !== null);

  const [cible, setCible] = useState<CibleOperation>('LOCAL');
  const [mode, setMode] = useState<ModeTerminal>('ACCES');
  const [uidApi, setUidApi] = useState(UID_SEED[0]);
  const [typeApi, setTypeApi] = useState<TypeOperationApi>('paiement');
  const [motifCredit, setMotifCredit] = useState('Rechargement au guichet');
  const [uid, setUid] = useState(
    () => cartes.find((carte) => carte.statut === 'ACTIVE')?.uid ?? cartes[0]?.uid ?? '',
  );
  const [zoneId, setZoneId] = useState(
    () => (zones.find((zone) => zone.niveauSecurite === 1) ?? zones[0])?.id ?? '',
  );
  const [sens, setSens] = useState<SensPassage>('ENTREE');
  const [quand, setQuand] = useState<CleHorodatage>('MAINTENANT');
  const [pointVente, setPointVente] = useState<PointVente>('CANTINE');
  const [montant, setMontant] = useState('1500');
  const [libelle, setLibelle] = useState(LIBELLES_ACHAT.CANTINE);

  const [enCours, setEnCours] = useState(false);
  const [courante, setCourante] = useState<Operation | null>(null);
  const [historique, setHistorique] = useState<Operation[]>([]);
  const [etapesVisibles, setEtapesVisibles] = useState(0);

  const minuteur = useRef<number | null>(null);

  // Le terminal choisi sur un onglet n'a pas forcément de sens sur l'autre
  // (un lecteur RFID ne peut pas émettre un paiement, et réciproquement) :
  // sans ça, le <select> affiche la première option de la nouvelle liste
  // sans que la config sous-jacente change, et la requête part avec
  // l'ancien terminal — un lecteur RFID pour un paiement, par exemple.
  useEffect(() => {
    const terminauxDisponibles = mode === 'ACCES' ? LECTEURS_API : TERMINAUX_MONETIQUE;
    if (!terminauxDisponibles.some((terminal) => terminal.id === configTerminal.terminalId)) {
      majConfigTerminal({ terminalId: terminauxDisponibles[0]?.id ?? '' });
    }
  }, [mode, configTerminal.terminalId, majConfigTerminal]);

  const carte = cartes.find((c) => c.uid === uid) ?? null;
  const porteur = carte
    ? (employes.find((employe) => employe.id === carte.employeId) ?? null)
    : null;
  const zone = zones.find((z) => z.id === zoneId) ?? null;
  const horodatagePrevu = construireHorodatage(quand);

  /* Cartes groupées par statut : l'opérateur repère d'un coup d'œil les
     cartes qui ne passeront pas les contrôles. */
  const groupesCartes = useMemo(
    () =>
      ORDRE_STATUT_CARTE.map((statut) => ({
        statut,
        cartes: cartes.filter((c) => c.statut === statut),
      })).filter((groupe) => groupe.cartes.length > 0),
    [cartes],
  );

  const groupesZones = useMemo(() => {
    const niveaux: NiveauSecurite[] = [1, 2, 3, 4];
    return niveaux
      .map((niveau) => ({
        niveau,
        zones: zones.filter((z) => z.niveauSecurite === niveau),
      }))
      .filter((groupe) => groupe.zones.length > 0);
  }, [zones]);

  const scenarios = useMemo(
    () => construireScenarios(cartes, employes, zones, accesJournal),
    [cartes, employes, zones, accesJournal],
  );

  /* Cumul du jour, calculé comme le fait le backend avant d'appliquer le
     plafond journalier de la carte. */
  const cumulJournalier = useMemo(() => {
    if (!carte) return 0;
    const debutJour = new Date();
    debutJour.setHours(0, 0, 0, 0);
    return transactions
      .filter(
        (transaction) =>
          transaction.carteUid === carte.uid &&
          transaction.type === 'PAIEMENT' &&
          transaction.statut === 'VALIDEE' &&
          new Date(transaction.horodatage) >= debutJour,
      )
      .reduce((somme, transaction) => somme + transaction.montant, 0);
  }, [carte, transactions]);

  const montantSaisi = montant.trim();
  const montantNumerique = Number(montantSaisi);
  const montantValide =
    montantSaisi !== '' && Number.isFinite(montantNumerique) && montantNumerique > 0;
  const erreurMontant =
    montantSaisi !== '' && !montantValide
      ? 'Saisissez un montant strictement positif, en francs CFA.'
      : undefined;

  const estCreditApi = mode === 'PAIEMENT' && typeApi !== 'paiement';

  /* Ce qui manque pour tirer sur le serveur. Le dire à l'avance vaut
     mieux que laisser partir une requête vouée à un 401 — la clé maître
     n'est requise que là où la carte doit prouver quelque chose, donc
     partout sauf sur un crédit. */
  const motifApiIndisponible = !uidApi.trim()
    ? 'Renseignez l’UID de la carte à présenter.'
    : !configTerminal.terminalId.trim()
      ? 'Choisissez le terminal qui émet la requête.'
      : !configTerminal.cleApi
        ? 'La clé d’API du terminal est requise : le serveur authentifie chaque terminal.'
        : !estCreditApi && !cleMaitreValide(configTerminal.cleMaitre)
          ? 'La clé maître anti-clonage doit faire 32 octets en hexadécimal (64 caractères).'
          : mode === 'PAIEMENT' && !montantValide
            ? 'Saisissez un montant strictement positif.'
            : estCreditApi && motifCredit.trim().length < 3
              ? 'Un crédit exige un motif : il part dans la piste d’audit.'
              : estCreditApi && !connecteApi
                ? 'Créditer une carte suppose une session ouverte avec un compte superviseur ou administrateur sécurité.'
                : null;

  const apiPret = motifApiIndisponible === null;

  /* Révélation progressive de la trace : une étape toutes les 220 ms, pour
     donner à voir l'enchaînement du diagramme de séquence. */
  useEffect(() => {
    if (!courante) {
      setEtapesVisibles(0);
      return;
    }
    const total = courante.etapes.length;
    if (animationsReduites()) {
      setEtapesVisibles(total);
      return;
    }
    setEtapesVisibles(1);
    let rendues = 1;
    const cadence = window.setInterval(() => {
      rendues += 1;
      setEtapesVisibles(rendues);
      if (rendues >= total) window.clearInterval(cadence);
    }, 220);
    return () => window.clearInterval(cadence);
  }, [courante]);

  // Une opération lancée puis abandonnée (navigation) ne doit pas s'exécuter.
  useEffect(
    () => () => {
      if (minuteur.current !== null) window.clearTimeout(minuteur.current);
    },
    [],
  );

  function afficher(operation: Operation) {
    setCourante(operation);
    setHistorique((liste) => [operation, ...liste].slice(0, 5));
  }

  function lancerBadgeage() {
    if (!carte || !zone) return;
    setEnCours(true);

    // Délai volontaire : laisse voir l'état de traitement du lecteur.
    minuteur.current = window.setTimeout(() => {
      const resultat = simulerBadgeage({
        uid: carte.uid,
        zoneId: zone.id,
        sens,
        horodatage: construireHorodatage(quand),
      });

      const succes = resultat.acces.resultat === 'AUTORISE';
      const operation: Operation = {
        id: resultat.acces.id,
        reference: resultat.acces.id,
        mode: 'ACCES',
        succes,
        verdict: succes ? 'ACCÈS AUTORISÉ' : 'ACCÈS REFUSÉ',
        detail: succes
          ? `Tourniquet ouvert en ${sens === 'ENTREE' ? 'entrée' : 'sortie'} — lecteur ${zone.lecteurId}.`
          : MOTIFS_REFUS[resultat.acces.motifRefus ?? 'CARTE_INCONNUE'],
        uid: carte.uid,
        porteur: porteur ? `${porteur.prenom} ${porteur.nom}` : 'Porteur inconnu',
        cible: zone.nom,
        horodatage: resultat.acces.horodatage,
        score: resultat.analyse.score,
        facteurs: resultat.analyse.facteurs,
        // Le moteur n'est interrogé que si les droits statiques ont tenu.
        analyseExecutee:
          resultat.decision.autorise || resultat.decision.motif === 'ANOMALIE_IA',
        distante: false,
        etapes: resultat.etapes,
        alerte: resultat.alerte,
      };

      afficher(operation);
      setEnCours(false);
      pousserToast(
        succes
          ? operation.score >= SEUIL_VIGILANCE
            ? 'attention'
            : 'succes'
          : 'erreur',
        succes ? 'Accès autorisé' : 'Accès refusé',
        succes
          ? `${zone.nom} — score d’anomalie ${operation.score}/100.`
          : `${zone.nom} — ${operation.detail}`,
      );
    }, 600);
  }

  function lancerPaiement() {
    if (!carte || !montantValide) return;
    setEnCours(true);

    minuteur.current = window.setTimeout(() => {
      const resultat = simulerPaiement({
        uid: carte.uid,
        pointVente,
        montant: montantNumerique,
        libelle: libelle.trim() || LIBELLES_ACHAT[pointVente],
      });

      // Le terminal peut ne pas rattacher la carte à un porteur : la
      // transaction n'est alors même pas créée.
      if (!resultat) {
        setEnCours(false);
        pousserToast(
          'erreur',
          'Carte inexploitable',
          'Aucun porteur ne correspond à cette carte : opération abandonnée par le terminal.',
        );
        return;
      }

      const succes = resultat.transaction.statut === 'VALIDEE';
      const operation: Operation = {
        id: resultat.transaction.id,
        reference: resultat.transaction.reference,
        mode: 'PAIEMENT',
        succes,
        verdict: succes ? 'PAIEMENT ACCEPTÉ' : 'PAIEMENT REFUSÉ',
        detail: succes
          ? `${formaterMontant(resultat.transaction.montant)} débités — nouveau solde ${formaterMontant(resultat.transaction.soldeApres)}.`
          : MOTIFS_REFUS_TRANSACTION[resultat.transaction.motifRefus ?? 'CARTE_INACTIVE'],
        uid: carte.uid,
        porteur: porteur ? `${porteur.prenom} ${porteur.nom}` : 'Porteur inconnu',
        cible: POINTS_VENTE[pointVente],
        horodatage: resultat.transaction.horodatage,
        score: resultat.analyse.score,
        facteurs: resultat.analyse.facteurs,
        analyseExecutee:
          resultat.decision.autorise || resultat.decision.motif === 'ANOMALIE_IA',
        distante: false,
        etapes: resultat.etapes,
        alerte: resultat.alerte,
      };

      afficher(operation);
      setEnCours(false);
      pousserToast(
        succes
          ? operation.score >= SEUIL_VIGILANCE
            ? 'attention'
            : 'succes'
          : 'erreur',
        succes ? 'Paiement accepté' : 'Paiement refusé',
        `${POINTS_VENTE[pointVente]} — ${operation.detail}`,
      );
    }, 600);
  }

  /* ---------------------------------------------------------------- */
  /* Exécution sur le serveur                                          */
  /* ---------------------------------------------------------------- */

  /**
   * Transpose la réponse du serveur dans la même structure que les
   * opérations simulées, pour que la colonne de trace, l'historique et
   * le bandeau de verdict n'aient pas à connaître l'origine du résultat.
   *
   * Le score et les facteurs restent vides : le backend ne fait pas
   * encore tourner de moteur de détection, et remplir ces champs
   * laisserait croire à une analyse qui n'a pas eu lieu.
   */
  function operationDepuisApi(resultat: ResultatApi, cibleLisible: string): Operation {
    return {
      id: `${resultat.reference}-${resultat.horodatage}`,
      reference: resultat.reference,
      mode,
      succes: resultat.succes,
      verdict: resultat.verdict,
      detail: resultat.detail,
      uid: uidApi,
      porteur: `Carte ${uidApi}`,
      cible: cibleLisible,
      horodatage: resultat.horodatage,
      score: 0,
      facteurs: [],
      analyseExecutee: false,
      distante: true,
      etapes: resultat.etapes,
      alerte: null,
    };
  }

  /** Zone du terminal choisi — le serveur l'impose, l'écran la reflète. */
  const zoneTerminal =
    TERMINAUX_API.find((t) => t.id === configTerminal.terminalId)?.zone ??
    configTerminal.terminalId;

  /**
   * Annonce le verdict. Un clone rejeté est le résultat *attendu* :
   * l'annoncer comme un échec brouillerait la démonstration.
   */
  function annoncer(resultat: ResultatApi, enClone = false) {
    pousserToast(
      resultat.succes || enClone ? 'succes' : 'erreur',
      resultat.verdict,
      enClone && !resultat.succes
        ? 'Anti-clonage démontré : le serveur a refusé une carte qui ne détient pas la clé.'
        : resultat.detail,
    );
  }

  async function lancerBadgeageApi(enClone: boolean) {
    setEnCours(true);
    try {
      const resultat = await badgerViaApi({
        uid: uidApi.trim(),
        sens: sens === 'ENTREE' ? 'entree' : 'sortie',
        config: configTerminal,
        enClone,
      });

      afficher(operationDepuisApi(resultat, zoneTerminal));
      annoncer(resultat, enClone);
    } finally {
      setEnCours(false);
    }
  }

  async function lancerPointageApi(enClone: boolean) {
    setEnCours(true);
    try {
      const resultat = await pointerViaApi({
        uid: uidApi.trim(),
        config: configTerminal,
        enClone,
      });

      afficher(operationDepuisApi(resultat, zoneTerminal));
      annoncer(resultat, enClone);
    } finally {
      setEnCours(false);
    }
  }

  async function lancerMonetiqueApi(enClone: boolean) {
    if (!montantValide) return;

    setEnCours(true);
    try {
      // Débit et crédit n'empruntent pas la même route : le second exige
      // en plus le jeton d'un compte d'encadrement.
      const resultat = estCreditApi
        ? await rechargerViaApi({
            uid: uidApi.trim(),
            montant: montantSaisi,
            type: typeApi === 'remboursement' ? 'remboursement' : 'rechargement',
            motif: motifCredit.trim(),
            config: configTerminal,
          })
        : await payerViaApi({
            uid: uidApi.trim(),
            montant: montantSaisi,
            config: configTerminal,
            enClone,
          });

      afficher(operationDepuisApi(resultat, configTerminal.terminalId));
      annoncer(resultat, enClone);
    } finally {
      setEnCours(false);
    }
  }

  function appliquerScenario(scenario: Scenario) {
    const reglage = scenario.reglage;
    if (!reglage) return;

    setMode(reglage.mode);
    setUid(reglage.uid);
    if (reglage.mode === 'ACCES') {
      setZoneId(reglage.zoneId);
      setSens(reglage.sens);
      setQuand(reglage.quand);
    } else {
      setPointVente(reglage.pointVente);
      setMontant(String(reglage.montant));
      setLibelle(reglage.libelle);
    }

    pousserToast(
      'info',
      'Scénario chargé',
      `${scenario.titre} — les paramètres sont prêts, lancez l’opération.`,
    );
  }

  function effacerTrace() {
    setCourante(null);
    setHistorique([]);
    pousserToast(
      'info',
      'Trace effacée',
      'La colonne de trace et l’historique de session ont été remis à zéro.',
    );
  }

  const totalEtapes = courante?.etapes.length ?? 0;

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,26rem)_1fr]">
      {/* ---------------------------------------------------------------- */}
      {/* Colonne de gauche — le terminal                                   */}
      {/* ---------------------------------------------------------------- */}
      <div className="flex flex-col gap-5">
        <Panneau
          titre="Terminal de simulation"
          soustitre={
            cible === 'API'
              ? 'Dialogue avec le backend : défi-réponse anti-clonage, clé de terminal, contraintes de la base.'
              : 'Rejoue la chaîne complète : lecteur, contrôle des droits, moteur IA, journal d’audit.'
          }
        >
          <div className="mb-3">
            <Onglets
              onglets={ONGLETS_CIBLE}
              actif={cible}
              onChange={setCible}
              label="Cible de l’opération"
            />
          </div>

          <Onglets
            onglets={ONGLETS_TERMINAL}
            actif={mode}
            onChange={setMode}
            label="Type de terminal simulé"
          />

          <form
            noValidate
            onSubmit={(evenement) => {
              evenement.preventDefault();
              if (cible === 'API') {
                if (mode === 'ACCES') void lancerBadgeageApi(false);
                else void lancerMonetiqueApi(false);
                return;
              }
              if (mode === 'ACCES') lancerBadgeage();
              else lancerPaiement();
            }}
            className="mt-4 flex flex-col gap-4"
          >
            {cible === 'API' ? (
              <FormulaireApi
                mode={mode}
                uid={uidApi}
                onUid={setUidApi}
                sens={sens}
                onSens={setSens}
                type={typeApi}
                onType={setTypeApi}
                montant={montant}
                onMontant={setMontant}
                erreurMontant={erreurMontant}
                motifCredit={motifCredit}
                onMotifCredit={setMotifCredit}
                config={configTerminal}
                onConfig={majConfigTerminal}
              />
            ) : (
            <>
            <Champ
              label="Carte présentée"
              obligatoire
              aide="Les cartes non actives restent sélectionnables : c’est ainsi qu’on éprouve le contrôle des droits."
            >
              {(proprietes) => (
                <Liste
                  {...proprietes}
                  value={uid}
                  onChange={(evenement) => setUid(evenement.target.value)}
                >
                  {groupesCartes.map((groupe) => (
                    <optgroup
                      key={groupe.statut}
                      label={`${GROUPES_STATUT_CARTE[groupe.statut]} (${groupe.cartes.length})`}
                    >
                      {groupe.cartes.map((option) => {
                        const detenteur = employes.find((e) => e.id === option.employeId);
                        return (
                          <option key={option.id} value={option.uid}>
                            {option.uid} ·{' '}
                            {detenteur
                              ? `${detenteur.prenom} ${detenteur.nom}`
                              : 'porteur inconnu'}{' '}
                            — {LIBELLES_STATUT_CARTE[option.statut]}
                          </option>
                        );
                      })}
                    </optgroup>
                  ))}
                </Liste>
              )}
            </Champ>

            {mode === 'ACCES' ? (
              <>
                <Champ label="Zone demandée" obligatoire>
                  {(proprietes) => (
                    <Liste
                      {...proprietes}
                      value={zoneId}
                      onChange={(evenement) => setZoneId(evenement.target.value)}
                    >
                      {groupesZones.map((groupe) => (
                        <optgroup
                          key={groupe.niveau}
                          label={`Niveau ${groupe.niveau} — ${NIVEAUX_SECURITE[groupe.niveau].libelle}`}
                        >
                          {groupe.zones.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.code} · {option.nom} — N{option.niveauSecurite}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Liste>
                  )}
                </Champ>

                <Champ label="Sens du passage">
                  {(proprietes) => (
                    <Liste
                      {...proprietes}
                      value={sens}
                      onChange={(evenement) =>
                        setSens(evenement.target.value as SensPassage)
                      }
                    >
                      <option value="ENTREE">Entrée</option>
                      <option value="SORTIE">Sortie</option>
                    </Liste>
                  )}
                </Champ>

                <Champ
                  label="Horodatage simulé"
                  aide={`Transmis au lecteur : ${formaterDateHeure(horodatagePrevu.toISOString())}`}
                >
                  {(proprietes) => (
                    <Liste
                      {...proprietes}
                      value={quand}
                      onChange={(evenement) =>
                        setQuand(evenement.target.value as CleHorodatage)
                      }
                    >
                      {OPTIONS_HORODATAGE.map((option) => (
                        <option key={option.cle} value={option.cle}>
                          {option.libelle}
                        </option>
                      ))}
                    </Liste>
                  )}
                </Champ>
              </>
            ) : (
              <>
                <Champ label="Point de vente" obligatoire>
                  {(proprietes) => (
                    <Liste
                      {...proprietes}
                      value={pointVente}
                      onChange={(evenement) => {
                        const choix = evenement.target.value as PointVente;
                        setPointVente(choix);
                        setLibelle(LIBELLES_ACHAT[choix]);
                      }}
                    >
                      {(Object.keys(POINTS_VENTE) as PointVente[]).map((cle) => (
                        <option key={cle} value={cle}>
                          {POINTS_VENTE[cle]}
                        </option>
                      ))}
                    </Liste>
                  )}
                </Champ>

                <Champ label="Montant à débiter" obligatoire erreur={erreurMontant}>
                  {(proprietes) => (
                    <Saisie
                      {...proprietes}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={100}
                      placeholder="1500"
                      value={montant}
                      onChange={(evenement) => setMontant(evenement.target.value)}
                    />
                  )}
                </Champ>

                <div className="-mt-1 flex flex-wrap gap-2">
                  {MONTANTS_RAPIDES.map((valeur) => (
                    <Bouton
                      key={valeur}
                      taille="sm"
                      aria-pressed={montantSaisi === String(valeur)}
                      onClick={() => setMontant(String(valeur))}
                      className={cx(
                        montantSaisi === String(valeur) &&
                          'border-accent/50 bg-accent-soft text-accent',
                      )}
                    >
                      {formaterNombre(valeur)} F
                    </Bouton>
                  ))}
                </div>

                <Champ label="Libellé de l’achat">
                  {(proprietes) => (
                    <Saisie
                      {...proprietes}
                      type="text"
                      placeholder={LIBELLES_ACHAT[pointVente]}
                      value={libelle}
                      onChange={(evenement) => setLibelle(evenement.target.value)}
                    />
                  )}
                </Champ>
              </>
            )}

            {/* Récapitulatif de ce qui va être présenté au lecteur */}
            {carte && (
              <div className="rounded-lg border border-border bg-surface-2 p-3">
                <div className="flex items-center gap-3">
                  <Avatar
                    initiales={porteur ? initiales(porteur.prenom, porteur.nom) : '??'}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-text">
                      {porteur ? `${porteur.prenom} ${porteur.nom}` : 'Porteur inconnu'}
                    </p>
                    <p className="truncate text-xs text-text-dim">
                      {porteur ? `${porteur.poste} · ${porteur.service}` : 'Carte orpheline'}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <Etiquette ton={TONS_STATUT_CARTE[carte.statut]} pastille>
                    Carte {LIBELLES_STATUT_CARTE[carte.statut]}
                  </Etiquette>
                  <NiveauZone
                    niveau={carte.niveauHabilitation}
                    libelle={NIVEAUX_SECURITE[carte.niveauHabilitation].libelle}
                  />
                  <Etiquette>
                    <Mono className="text-xs" titre="UID RFID/NFC de la carte">
                      {carte.uid}
                    </Mono>
                  </Etiquette>
                </div>

                <dl className="mt-2">
                  {mode === 'ACCES' && zone ? (
                    <>
                      <LigneDefinition libelle="Niveau requis">
                        <NiveauZone
                          niveau={zone.niveauSecurite}
                          libelle={NIVEAUX_SECURITE[zone.niveauSecurite].libelle}
                        />
                      </LigneDefinition>
                      <LigneDefinition libelle="Ouverture de la zone">
                        <span className="tabular">
                          {zone.ouvertureDebut} – {zone.ouvertureFin}
                        </span>
                      </LigneDefinition>
                      <LigneDefinition libelle="Services autorisés">
                        <span className="text-right">
                          {zone.niveauSecurite === 1
                            ? 'Tout le personnel'
                            : zone.servicesAutorises.join(', ')}
                        </span>
                      </LigneDefinition>
                      <LigneDefinition libelle="Lecteur">
                        <Mono>{zone.lecteurId}</Mono>
                      </LigneDefinition>
                    </>
                  ) : (
                    <>
                      <LigneDefinition libelle="Solde disponible">
                        <span className="tabular">{formaterMontant(carte.solde)}</span>
                      </LigneDefinition>
                      <LigneDefinition libelle="Plafond journalier">
                        <span className="tabular">
                          {formaterMontant(carte.plafondJournalier)}
                        </span>
                      </LigneDefinition>
                      <LigneDefinition libelle="Déjà dépensé aujourd’hui">
                        <span className="tabular">{formaterMontant(cumulJournalier)}</span>
                      </LigneDefinition>
                      <LigneDefinition libelle="Solde après paiement">
                        <span
                          className={cx(
                            'tabular',
                            montantValide && montantNumerique > carte.solde
                              ? 'text-danger'
                              : 'text-text',
                          )}
                        >
                          {montantValide
                            ? montantNumerique > carte.solde
                              ? 'Solde insuffisant'
                              : formaterMontant(carte.solde - montantNumerique)
                            : '—'}
                        </span>
                      </LigneDefinition>
                    </>
                  )}
                </dl>
              </div>
            )}
            </>
            )}

            <Bouton
              type="submit"
              variante="primaire"
              taille="md"
              chargement={enCours}
              disabled={
                cible === 'API'
                  ? !apiPret
                  : mode === 'ACCES'
                    ? !carte || !zone
                    : !carte || !montantValide
              }
              iconeGauche={
                mode === 'ACCES' ? (
                  <ScanLine className="size-5" aria-hidden="true" />
                ) : (
                  <Banknote className="size-5" aria-hidden="true" />
                )
              }
              className="h-14 w-full text-base"
            >
              {mode === 'ACCES'
                ? 'Présenter la carte'
                : estCreditApi
                  ? 'Créditer la carte'
                  : 'Valider le paiement'}
            </Bouton>

            {/* Le pointage emprunte le même lecteur et la même preuve que
                le badgeage : il a sa place ici, et nulle part ailleurs. */}
            {cible === 'API' && mode === 'ACCES' && (
              <Bouton
                taille="md"
                chargement={enCours}
                disabled={!apiPret}
                onClick={() => void lancerPointageApi(false)}
                iconeGauche={<Clock className="size-5" aria-hidden="true" />}
                className="w-full"
              >
                Pointer (entrée ou sortie)
              </Bouton>
            )}

            {/* La contre-épreuve : même UID, clé maître inconnue. Le
                serveur doit répondre 401 — c'est la démonstration que
                copier l'UID d'une carte ne suffit pas à la cloner. Sans
                objet pour un crédit, où la carte ne prouve rien. */}
            {cible === 'API' && !estCreditApi && (
              <Bouton
                variante="danger"
                taille="md"
                chargement={enCours}
                disabled={!apiPret}
                onClick={() =>
                  mode === 'ACCES'
                    ? void lancerBadgeageApi(true)
                    : void lancerMonetiqueApi(true)
                }
                iconeGauche={<ShieldAlert className="size-5" aria-hidden="true" />}
                className="w-full"
              >
                {mode === 'ACCES'
                  ? 'Présenter une carte clonée'
                  : 'Payer avec une carte clonée'}
              </Bouton>
            )}

            {cible === 'API' && !apiPret && (
              <p className="text-xs text-warning" role="status">
                {motifApiIndisponible}
              </p>
            )}
          </form>
        </Panneau>

        <Panneau
          titre="Scénarios de démonstration"
          soustitre="Remplissent le formulaire sans le soumettre : vérifiez les paramètres, puis lancez."
        >
          <ul className="flex flex-col gap-2">
            {scenarios.map((scenario) => (
              <li key={scenario.cle}>
                <button
                  type="button"
                  disabled={!scenario.reglage}
                  onClick={() => appliquerScenario(scenario)}
                  className={cx(
                    'flex w-full items-start gap-2.5 rounded-lg border border-border bg-surface-2 p-3 text-left',
                    'transition-colors duration-150',
                    scenario.reglage
                      ? 'cursor-pointer hover:border-border-strong hover:bg-surface-3'
                      : 'cursor-not-allowed opacity-45',
                  )}
                >
                  <ChevronRight
                    className="mt-0.5 size-4 shrink-0 text-accent"
                    aria-hidden="true"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-text">
                      {scenario.titre}
                    </span>
                    <span className="mt-0.5 block text-xs leading-relaxed text-text-dim">
                      {scenario.reglage
                        ? scenario.explication
                        : 'Aucune combinaison de carte et de zone ne permet ce scénario dans le jeu de données courant.'}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Panneau>
      </div>

      {/* ---------------------------------------------------------------- */}
      {/* Colonne de droite — la trace d'exécution                          */}
      {/* ---------------------------------------------------------------- */}
      <div className="flex flex-col gap-5">
        <Panneau
          titre="Trace d’exécution"
          soustitre={
            courante
              ? `Référence ${courante.reference} — ${formaterDateHeure(courante.horodatage)}`
              : 'Chaque étape reproduit un message du diagramme de séquence.'
          }
          actions={
            courante ? (
              <Bouton
                taille="sm"
                variante="fantome"
                iconeGauche={<Trash2 className="size-4" aria-hidden="true" />}
                onClick={effacerTrace}
              >
                Effacer la trace
              </Bouton>
            ) : null
          }
        >
          {!courante ? (
            <EtatVide
              titre="Aucune opération simulée"
              message="Présentez une carte au lecteur ou validez un paiement : la trace du traitement — contrôle des droits, analyse du moteur IA, scellement dans le journal d’audit — s’affichera ici, étape par étape."
              icone={<ScanLine className="size-8" aria-hidden="true" />}
            />
          ) : (
            <div className="flex flex-col gap-5">
              {/* Verdict */}
              <div
                role="status"
                aria-live="polite"
                className={cx(
                  'flex flex-wrap items-start gap-3 rounded-card border p-4 sm:p-5',
                  courante.succes
                    ? 'border-success/40 bg-success-soft'
                    : 'border-danger/40 bg-danger-soft',
                )}
              >
                {courante.succes ? (
                  <CircleCheck className="size-7 shrink-0 text-success" aria-hidden="true" />
                ) : (
                  <CircleX className="size-7 shrink-0 text-danger" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1">
                  <p
                    className={cx(
                      'text-base font-semibold tracking-tight',
                      courante.succes ? 'text-success' : 'text-danger',
                    )}
                  >
                    {courante.verdict}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-text">
                    {courante.detail}
                  </p>
                  <p className="mt-1.5 text-xs text-text-muted">
                    <Mono className="text-xs">{courante.uid}</Mono> · {courante.porteur} ·{' '}
                    {courante.cible} · {formaterDateHeure(courante.horodatage)}
                  </p>
                </div>
              </div>

              {/* Chronologie */}
              <div>
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold tracking-wider text-text-dim uppercase">
                    Déroulé du traitement
                  </h3>
                  <p className="text-xs tabular text-text-dim">
                    {Math.min(etapesVisibles, totalEtapes)} / {totalEtapes} étapes
                  </p>
                </div>

                <ol
                  className="mt-3 ml-3 border-l border-border"
                  aria-busy={etapesVisibles < totalEtapes}
                >
                  {courante.etapes.slice(0, etapesVisibles).map((etape, index) => {
                    const apparence = APPARENCE_ETAPE[etape.statut];
                    const Icone = apparence.icone;
                    return (
                      <li
                        key={index}
                        className="relative animate-slide-in pb-5 pl-6 last:pb-0"
                      >
                        <span
                          className={cx(
                            'absolute -left-[11px] top-0 grid size-[22px] place-items-center rounded-full border',
                            apparence.classes,
                          )}
                        >
                          <Icone className="size-3" strokeWidth={2.5} aria-hidden="true" />
                          <span className="sr-only">{apparence.mot} — </span>
                        </span>
                        <p className="text-[0.6875rem] font-semibold tracking-wider text-text-dim uppercase">
                          {etape.acteur}
                        </p>
                        <p className="mt-0.5 text-sm leading-relaxed text-text">
                          {etape.libelle}
                        </p>
                      </li>
                    );
                  })}
                </ol>
              </div>

              {/* Analyse du moteur IA */}
              {courante.analyseExecutee ? (
                <div className="rounded-card border border-ai/30 bg-ai-soft p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-ai uppercase">
                      <Sparkles className="size-4" aria-hidden="true" />
                      Analyse du moteur IA
                    </h3>
                    <JaugeScore score={courante.score} avecValeur />
                  </div>

                  <p className="mt-2 text-xs leading-relaxed text-text-muted">
                    Seuil de déclenchement d’alerte : {SEUIL_ANOMALIE}/100 — score{' '}
                    {courante.score >= SEUIL_ANOMALIE
                      ? 'au-dessus du seuil, l’accès est bloqué et une alerte est levée'
                      : courante.score >= SEUIL_VIGILANCE
                        ? 'en zone de vigilance, sous le seuil de blocage'
                        : 'dans la normale'}
                    .
                  </p>

                  {courante.facteurs.length > 0 ? (
                    <ul className="mt-3 flex flex-col gap-2">
                      {courante.facteurs.map((facteur, index) => (
                        <li
                          key={index}
                          className="flex gap-2 text-sm leading-relaxed text-text"
                        >
                          <TriangleAlert
                            className="mt-0.5 size-3.5 shrink-0 text-ai"
                            aria-hidden="true"
                          />
                          <span>{facteur}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-sm leading-relaxed text-text-muted">
                      Aucun signal d’anomalie : le comportement correspond au profil
                      habituel du porteur.
                    </p>
                  )}
                </div>
              ) : (
                <p className="flex gap-2 rounded-lg border border-border bg-surface-2 p-3 text-xs leading-relaxed text-text-dim">
                  <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {courante.distante
                      ? 'Aucun score : le backend enregistre l’opération et applique ses contraintes, mais ne fait pas encore tourner de moteur de détection. Le score affiché par la simulation locale n’a pas d’équivalent côté serveur.'
                      : 'Moteur IA non sollicité : les droits statiques de la carte ont rejeté la demande avant l’analyse comportementale, conformément à l’ordre d’évaluation du diagramme de séquence.'}
                  </span>
                </p>
              )}

              {/* Alerte levée */}
              {courante.alerte && (
                <div className="rounded-card border border-danger/40 bg-danger-soft p-4">
                  <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-danger uppercase">
                    <ShieldAlert className="size-4" aria-hidden="true" />
                    Alerte levée
                  </h3>
                  <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-medium text-text">
                    {TYPES_ALERTE[courante.alerte.type].libelle}
                    <Etiquette ton={TONS_GRAVITE[courante.alerte.gravite]} pastille>
                      Gravité {LIBELLES_GRAVITE[courante.alerte.gravite]}
                    </Etiquette>
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-text-muted">
                    {courante.alerte.message}
                  </p>
                  <Link
                    to="/alertes"
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-sm font-medium text-accent transition-colors duration-150 hover:text-accent-hover"
                  >
                    Ouvrir la file de traitement
                    <ArrowUpRight className="size-4" aria-hidden="true" />
                  </Link>
                </div>
              )}
            </div>
          )}
        </Panneau>

        <Panneau
          titre="Dernières opérations"
          soustitre="Les cinq dernières opérations de la session — cliquez pour réafficher leur trace."
        >
          {historique.length === 0 ? (
            <p className="text-sm text-text-dim">
              Aucune opération enregistrée depuis l’ouverture de cet écran.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {historique.map((operation) => {
                const affichee = courante?.id === operation.id;
                return (
                  <li key={operation.id}>
                    <button
                      type="button"
                      onClick={() => setCourante(operation)}
                      aria-current={affichee ? 'true' : undefined}
                      className={cx(
                        'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-left',
                        'transition-colors duration-150',
                        affichee
                          ? 'border-accent/50 bg-surface-2'
                          : 'border-border bg-surface hover:border-border-strong hover:bg-surface-2',
                      )}
                    >
                      {operation.succes ? (
                        <CircleCheck
                          className="size-4 shrink-0 text-success"
                          aria-hidden="true"
                        />
                      ) : (
                        <CircleX className="size-4 shrink-0 text-danger" aria-hidden="true" />
                      )}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-text">
                          {operation.mode === 'ACCES' ? 'Badgeage' : 'Paiement'} ·{' '}
                          {operation.cible}
                        </span>
                        <span className="block truncate text-xs text-text-dim">
                          {operation.porteur} — {operation.detail}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-xs tabular text-text-dim">
                          {formaterDateHeure(operation.horodatage)}
                        </span>
                        {operation.analyseExecutee && (
                          <span className="block text-[0.6875rem] tabular text-text-dim">
                            score {operation.score}/100
                          </span>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panneau>
      </div>
    </div>
  );
}
