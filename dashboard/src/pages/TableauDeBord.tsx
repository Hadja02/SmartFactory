/**
 * Tableau de bord — page d'accueil de la console.
 *
 * Le même état se lit de deux façons selon le rôle de la session :
 * l'employé n'a besoin que de sa situation personnelle, l'encadrement
 * pilote l'exploitation du site (accès, alertes IA, monétique, zones).
 * Le découpage en deux composants distincts évite tout appel de hook
 * conditionnel et ne charge que les agrégations réellement affichées.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  CalendarClock,
  Clock,
  CreditCard,
  DoorOpen,
  Inbox,
  Radio,
  ScanLine,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Timer,
  UserCheck,
  Wallet,
} from 'lucide-react';
import {
  AireMonetique,
  BarresAlertes,
  CourbeAcces,
  HistogrammeHoraire,
} from '@/components/charts';
import {
  Avatar,
  Etiquette,
  EtatVide,
  Indicateur,
  JaugeScore,
  Mono,
  NiveauZone,
  Panneau,
  cx,
  type TonEtiquette,
} from '@/components/ui';
import {
  alertesParType,
  indicateursDuJour,
  occupationZones,
  repartitionHoraire,
  syntheseEmploye,
  tendanceAcces,
  tendanceMonetique,
} from '@/store/selectors';
import { useStore } from '@/store/useStore';
import {
  NIVEAUX_SECURITE,
  POINTS_VENTE,
  TYPES_ALERTE,
  type Gravite,
  type Session,
  type Transaction,
} from '@/types';
import {
  formaterDateHeure,
  formaterDateLongue,
  formaterHeurePrecise,
  formaterMontant,
  formaterNombre,
  formaterRelatif,
  initiales,
} from '@/lib/format';

/* ------------------------------------------------------------------ */
/* Barèmes locaux                                                       */
/* ------------------------------------------------------------------ */

/** Au-delà de ce taux, la proportion de refus mérite une vérification. */
const SEUIL_TAUX_REFUS = 8;

/** Priorité de traitement : la file d'alertes se lit de haut en bas. */
const ORDRE_GRAVITE: Record<Gravite, number> = {
  CRITIQUE: 0,
  ELEVEE: 1,
  MOYENNE: 2,
  FAIBLE: 3,
};

const LIBELLE_GRAVITE: Record<Gravite, string> = {
  CRITIQUE: 'Critique',
  ELEVEE: 'Élevée',
  MOYENNE: 'Moyenne',
  FAIBLE: 'Faible',
};

const TON_GRAVITE: Record<Gravite, TonEtiquette> = {
  CRITIQUE: 'danger',
  ELEVEE: 'attention',
  MOYENNE: 'info',
  FAIBLE: 'neutre',
};

/** Filet de couleur en tête de ligne, doublé du libellé de gravité. */
const BORDURE_GRAVITE: Record<Gravite, string> = {
  CRITIQUE: 'border-l-danger',
  ELEVEE: 'border-l-warning',
  MOYENNE: 'border-l-accent',
  FAIBLE: 'border-l-border-strong',
};

/* ------------------------------------------------------------------ */
/* Outils locaux                                                        */
/* ------------------------------------------------------------------ */

/**
 * Instant de référence rafraîchi périodiquement.
 *
 * Les libellés « il y a 3 min » vieillissent tout seuls : le store ne
 * change pas tant qu'aucun badgeage n'arrive, il faut donc provoquer un
 * rendu à intervalle régulier pour que l'horodatage relatif reste juste.
 */
function useInstantRafraichi(intervalleMs: number): number {
  const [instant, setInstant] = useState(() => Date.now());

  useEffect(() => {
    const minuteur = setInterval(() => setInstant(Date.now()), intervalleMs);
    return () => clearInterval(minuteur);
  }, [intervalleMs]);

  return instant;
}

/**
 * Lien présenté comme un bouton secondaire.
 * Naviguer reste l'affaire d'un vrai lien : clic milieu, nouvel onglet et
 * copie d'adresse continuent de fonctionner.
 */
function LienBouton({
  to,
  children,
  icone,
}: {
  to: string;
  children: ReactNode;
  icone?: ReactNode;
}) {
  return (
    <Link
      to={to}
      className={cx(
        'inline-flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-4',
        'border border-border-strong bg-surface-2 text-sm text-text whitespace-nowrap',
        'transition-colors duration-150 hover:border-border-hover hover:bg-surface-3',
      )}
    >
      {children}
      {icone}
    </Link>
  );
}

/** Pastille « En direct » : le point pulse pour signaler un flux vivant. */
function PastilleDirect() {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-success/30 bg-success-soft px-2 py-0.5 text-xs font-medium text-success">
      <span
        aria-hidden="true"
        className="size-1.5 animate-pulse-dot rounded-full bg-current"
      />
      En direct
    </span>
  );
}

/** Rangée titre / valeur d'une liste dense, avec séparateur. */
function Rangee({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <li className={cx('border-b border-border/60 last:border-0', className)}>{children}</li>
  );
}

/** Date du jour, première lettre en capitale (« Samedi 18 juillet 2026 »). */
function dateDuJour(): string {
  const libelle = formaterDateLongue(new Date().toISOString());
  return libelle.charAt(0).toUpperCase() + libelle.slice(1);
}

/**
 * Accorde un mot en nombre. Les compteurs de la console descendent souvent
 * à zéro ou à un : « 1 paiement validé » plutôt que « 1 paiements validés ».
 */
function accorder(nombre: number, singulier: string, pluriel?: string): string {
  return nombre > 1 ? (pluriel ?? `${singulier}s`) : singulier;
}

/* ================================================================== */
/* Aiguillage                                                          */
/* ================================================================== */

export default function TableauDeBord() {
  const session = useStore((etat) => etat.session);

  // Le shell n'affiche cette page qu'authentifié ; garde-fou de typage.
  if (!session) return null;

  return session.role === 'EMPLOYE' ? (
    <VuePersonnelle session={session} />
  ) : (
    <VueExploitation />
  );
}

/* ================================================================== */
/* Vue employé — sa carte, ses heures, ses derniers mouvements         */
/* ================================================================== */

function VuePersonnelle({ session }: { session: Session }) {
  const employes = useStore((etat) => etat.employes);
  const cartes = useStore((etat) => etat.cartes);
  const zones = useStore((etat) => etat.zones);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const transactions = useStore((etat) => etat.transactions);
  const presences = useStore((etat) => etat.presences);
  const alertes = useStore((etat) => etat.alertes);

  const employe = employes.find((e) => e.id === session.employeId);
  const carte = cartes.find((c) => c.employeId === session.employeId);

  const synthese = useMemo(
    () =>
      syntheseEmploye(session.employeId, presences, transactions, accesJournal, alertes),
    [session.employeId, presences, transactions, accesJournal, alertes],
  );

  const zonesParId = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);

  const derniersBadgeages = useMemo(
    () => accesJournal.filter((a) => a.employeId === session.employeId).slice(0, 5),
    [accesJournal, session.employeId],
  );

  const dernieresOperations = useMemo(
    () => transactions.filter((t) => t.employeId === session.employeId).slice(0, 5),
    [transactions, session.employeId],
  );

  // Une session ouverte par l'API désigne un compte de la base, qui n'a
  // pas de fiche dans le jeu de données local : cette vue, entièrement
  // bâtie sur la maquette, n'a rien à en dire. Renvoyer vers l'espace
  // personnel, lui servi par le serveur, vaut mieux qu'un écran vide.
  if (!employe) {
    return (
      <Panneau titre="Tableau de bord">
        <EtatVide
          titre="Vue personnelle indisponible pour un compte serveur"
          message="Ce tableau de bord agrège le jeu de données local, qui ne contient pas de fiche pour ce compte. Votre carte, votre solde et vos pointages réels sont dans « Mon espace »."
          action={
            <Link
              to="/mon-espace"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-strong bg-surface-2 px-3 text-sm text-text transition-colors duration-150 hover:bg-surface-3"
            >
              Ouvrir mon espace
            </Link>
          }
        />
      </Panneau>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Bandeau de bienvenue */}
      <section className="relative overflow-hidden rounded-card border border-border bg-surface p-5 shadow-raised sm:p-6">
        <div aria-hidden="true" className="absolute inset-0 bg-grid opacity-40" />
        <div
          aria-hidden="true"
          className="absolute -right-20 -top-24 size-64 rounded-full bg-accent/8 blur-3xl"
        />

        <div className="relative flex flex-wrap items-center gap-4">
          <Avatar initiales={initiales(employe.prenom, employe.nom)} taille="lg" />

          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-semibold tracking-tight text-text">
              Bonjour {employe.prenom} {employe.nom}
            </h2>
            <p className="mt-0.5 truncate text-sm text-text-muted">
              {employe.poste} · Service {employe.service}
            </p>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-text-dim">
              <Mono titre="Matricule">{employe.matricule}</Mono>
              <span aria-hidden="true">·</span>
              <span>{dateDuJour()}</span>
              <span aria-hidden="true">·</span>
              <span>
                Horaire habituel {employe.horaireDebut} – {employe.horaireFin}
              </span>
            </p>
          </div>

          <LienBouton
            to="/mon-espace"
            icone={<ArrowRight className="size-4" aria-hidden="true" />}
          >
            Mon espace
          </LienBouton>
        </div>
      </section>

      {/* Quatre repères personnels */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Solde de ma carte"
          valeur={carte ? formaterNombre(carte.solde) : '—'}
          unite={carte ? 'F CFA' : undefined}
          ton={carte ? 'info' : 'neutre'}
          icone={<Wallet className="size-4" aria-hidden="true" />}
          detail={
            carte
              ? `Plafond ${formaterNombre(carte.plafondJournalier)} F CFA par jour`
              : 'Aucune carte émise à votre nom'
          }
        />
        <Indicateur
          libelle="Heures du mois"
          valeur={formaterNombre(synthese.heuresMois)}
          unite="h"
          icone={<Clock className="size-4" aria-hidden="true" />}
          detail="Cumul des trente derniers jours"
        />
        <Indicateur
          libelle="Présences du mois"
          valeur={synthese.presencesMois}
          unite={accorder(synthese.presencesMois, 'jour')}
          icone={<CalendarClock className="size-4" aria-hidden="true" />}
          detail="Journées effectivement pointées"
        />
        <Indicateur
          libelle="Retards"
          valeur={synthese.retardsMois}
          unite={accorder(synthese.retardsMois, 'jour')}
          ton={synthese.retardsMois > 0 ? 'attention' : 'succes'}
          icone={<Timer className="size-4" aria-hidden="true" />}
          detail={
            synthese.retardsMois > 0
              ? 'Arrivées après votre heure habituelle'
              : 'Aucun retard sur la période'
          }
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        {/* Derniers badgeages */}
        <Panneau
          titre="Mes derniers badgeages"
          soustitre="Mes passages les plus récents"
          sansPadding
        >
          {derniersBadgeages.length === 0 ? (
            <EtatVide
              titre="Aucun badgeage enregistré"
              message="Vos passages apparaîtront ici dès votre premier badgeage sur un lecteur du site."
              icone={<ScanLine className="size-8" aria-hidden="true" />}
            />
          ) : (
            <ul>
              {derniersBadgeages.map((acces) => {
                const autorise = acces.resultat === 'AUTORISE';
                return (
                  <Rangee key={acces.id}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-text">
                          {zonesParId.get(acces.zoneId)?.nom ?? 'Zone inconnue'}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-xs tabular text-text-dim">
                          {formaterDateHeure(acces.horodatage)} ·{' '}
                          {acces.sens === 'ENTREE' ? 'entrée' : 'sortie'}
                        </p>
                      </div>
                      <Etiquette ton={autorise ? 'succes' : 'danger'} pastille>
                        {autorise ? 'Autorisé' : 'Refusé'}
                      </Etiquette>
                    </div>
                  </Rangee>
                );
              })}
            </ul>
          )}
        </Panneau>

        {/* Dernières opérations monétiques */}
        <Panneau
          titre="Mes dernières opérations"
          soustitre="Porte-monnaie électronique"
          sansPadding
        >
          {dernieresOperations.length === 0 ? (
            <EtatVide
              titre="Aucune opération"
              message="Vos paiements et rechargements s'afficheront ici."
              icone={<Wallet className="size-8" aria-hidden="true" />}
            />
          ) : (
            <ul>
              {dernieresOperations.map((operation) => (
                <Rangee key={operation.id}>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-text">
                        {operation.libelle}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-text-dim">
                        {POINTS_VENTE[operation.pointVente]} ·{' '}
                        <span className="font-mono tabular">
                          {formaterDateHeure(operation.horodatage)}
                        </span>
                      </p>
                    </div>
                    <MontantOperation operation={operation} />
                  </div>
                </Rangee>
              ))}
            </ul>
          )}
        </Panneau>
      </div>
    </div>
  );
}

/** Montant signé d'une opération, refus signalé par un mot et non par la couleur. */
function MontantOperation({ operation }: { operation: Transaction }) {
  const debit = operation.type === 'PAIEMENT';
  const refusee = operation.statut !== 'VALIDEE';

  return (
    <div className="flex shrink-0 items-center gap-2">
      {refusee && (
        <Etiquette ton={operation.statut === 'REFUSEE' ? 'danger' : 'attention'}>
          {operation.statut === 'REFUSEE' ? 'Refusée' : 'En attente'}
        </Etiquette>
      )}
      <span
        className={cx(
          'text-sm font-medium tabular whitespace-nowrap',
          refusee ? 'text-text-dim line-through' : debit ? 'text-text' : 'text-success',
        )}
      >
        {debit ? '−' : '+'} {formaterMontant(operation.montant)}
      </span>
    </div>
  );
}

/* ================================================================== */
/* Vue exploitation — superviseur et administrateur sécurité           */
/* ================================================================== */

function VueExploitation() {
  const employes = useStore((etat) => etat.employes);
  const cartes = useStore((etat) => etat.cartes);
  const zones = useStore((etat) => etat.zones);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const transactions = useStore((etat) => etat.transactions);
  const presences = useStore((etat) => etat.presences);
  const alertes = useStore((etat) => etat.alertes);

  // Le store re-rend déjà à chaque badgeage ; ce battement ne sert qu'à
  // faire vieillir les horodatages relatifs entre deux événements.
  const instant = useInstantRafraichi(30_000);

  const indicateurs = useMemo(
    () =>
      indicateursDuJour(employes, cartes, accesJournal, transactions, presences, alertes),
    [employes, cartes, accesJournal, transactions, presences, alertes],
  );

  const serieAcces = useMemo(() => tendanceAcces(accesJournal, 14), [accesJournal]);
  const serieHoraire = useMemo(() => repartitionHoraire(accesJournal), [accesJournal]);
  const serieMonetique = useMemo(() => tendanceMonetique(transactions, 14), [transactions]);
  const repartitionAlertes = useMemo(() => alertesParType(alertes), [alertes]);

  const employesParId = useMemo(() => new Map(employes.map((e) => [e.id, e])), [employes]);
  const zonesParId = useMemo(() => new Map(zones.map((z) => [z.id, z])), [zones]);

  // `accesJournal` est déjà trié du plus récent au plus ancien.
  const flux = useMemo(() => accesJournal.slice(0, 8), [accesJournal]);

  const alertesATraiter = useMemo(
    () =>
      alertes
        .filter((a) => a.statut === 'NOUVELLE' || a.statut === 'EN_COURS')
        .sort(
          (a, b) =>
            ORDRE_GRAVITE[a.gravite] - ORDRE_GRAVITE[b.gravite] ||
            b.horodatage.localeCompare(a.horodatage),
        )
        .slice(0, 5),
    [alertes],
  );

  const occupation = useMemo(
    () => occupationZones(zones, accesJournal).slice(0, 6),
    [zones, accesJournal],
  );

  // Référence de la barre de progression : la zone la plus fréquentée.
  const pointeZone = Math.max(1, ...occupation.map((o) => o.passages24h));

  const tauxRefusEleve = indicateurs.tauxRefus > SEUIL_TAUX_REFUS;

  return (
    <div className="flex flex-col gap-5">
      {/* Contexte du jour */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">
          {dateDuJour()} — activité du site en temps réel
        </p>
        <LienBouton
          to="/terminal"
          icone={<ArrowRight className="size-4" aria-hidden="true" />}
        >
          <ScanLine className="size-4" aria-hidden="true" />
          Simuler un badgeage
        </LienBouton>
      </div>

      {/* Six indicateurs du jour */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <Indicateur
          libelle="Présents"
          valeur={indicateurs.presentsMaintenant}
          unite={`sur ${indicateurs.effectifActif}`}
          icone={<UserCheck className="size-4" aria-hidden="true" />}
          detail="Employés pointés sur site"
        />
        <Indicateur
          libelle="Accès du jour"
          valeur={formaterNombre(indicateurs.accesJour)}
          unite={accorder(indicateurs.accesJour, 'passage')}
          icone={<DoorOpen className="size-4" aria-hidden="true" />}
          detail={`dont ${formaterNombre(indicateurs.refusJour)} ${accorder(
            indicateurs.refusJour,
            'refusé',
          )}`}
        />
        <Indicateur
          libelle="Taux de refus"
          valeur={indicateurs.tauxRefus.toFixed(1).replace('.', ',')}
          unite="%"
          ton={tauxRefusEleve ? 'attention' : 'neutre'}
          icone={<ShieldX className="size-4" aria-hidden="true" />}
          detail={
            tauxRefusEleve
              ? `Au-dessus du seuil de ${SEUIL_TAUX_REFUS} %`
              : 'Dans la normale du site'
          }
        />
        <Indicateur
          libelle="Alertes nouvelles"
          valeur={indicateurs.alertesNouvelles}
          ton={indicateurs.alertesNouvelles > 0 ? 'danger' : 'succes'}
          icone={<ShieldAlert className="size-4" aria-hidden="true" />}
          // « dont » annonçait une inclusion qui n'existe pas : les
          // nouvelles se comptent par statut, les critiques par gravité
          // — une critique déjà prise en charge n'est plus nouvelle. Le
          // tableau affichait donc « 1 nouvelle, dont 2 critiques ».
          detail={
            indicateurs.alertesCritiques > 0
              ? `${indicateurs.alertesCritiques} ${accorder(
                  indicateurs.alertesCritiques,
                  'critique',
                )} ${accorder(indicateurs.alertesCritiques, 'ouverte')} au total`
              : indicateurs.alertesNouvelles > 0
                ? 'Aucune de gravité critique'
                : 'File de traitement vide'
          }
        />
        <Indicateur
          libelle="Encaissements"
          valeur={formaterNombre(indicateurs.montantJour)}
          unite="F CFA"
          icone={<Wallet className="size-4" aria-hidden="true" />}
          detail={`${formaterNombre(indicateurs.transactionsJour)} ${accorder(
            indicateurs.transactionsJour,
            'paiement',
          )} ${accorder(indicateurs.transactionsJour, 'validé')}`}
        />
        <Indicateur
          libelle="Cartes actives"
          valeur={indicateurs.cartesActives}
          icone={<CreditCard className="size-4" aria-hidden="true" />}
          detail={`${indicateurs.cartesBloquees} ${accorder(
            indicateurs.cartesBloquees,
            'suspendue',
          )} ou ${accorder(indicateurs.cartesBloquees, 'révoquée')}`}
        />
      </div>

      {/* Panneaux : les blocs larges occupent deux colonnes sur trois */}
      <div className="grid gap-5 xl:grid-cols-3">
        <Panneau
          className="xl:col-span-2"
          titre="Tendance des accès"
          soustitre="14 derniers jours"
        >
          <CourbeAcces donnees={serieAcces} />
        </Panneau>

        <Panneau titre="Affluence par heure" soustitre="Dernières 24 heures">
          <HistogrammeHoraire donnees={serieHoraire} />
        </Panneau>

        {/* Flux temps réel */}
        <Panneau
          className="xl:col-span-2"
          titre="Flux des badgeages"
          soustitre="Passages les plus récents, horodatage à la seconde"
          actions={<PastilleDirect />}
          sansPadding
        >
          {flux.length === 0 ? (
            <EtatVide
              titre="Aucun passage enregistré"
              message="Les badgeages apparaîtront ici dès qu'une carte sera présentée à un lecteur."
              icone={<Radio className="size-8" aria-hidden="true" />}
            />
          ) : (
            <ul>
              {flux.map((acces) => {
                const autorise = acces.resultat === 'AUTORISE';
                const employe = acces.employeId
                  ? employesParId.get(acces.employeId)
                  : undefined;

                return (
                  <Rangee key={acces.id}>
                    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-4 sm:px-5">
                      <div className="flex min-w-0 flex-1 items-baseline gap-3">
                        <span className="shrink-0 font-mono text-xs tabular text-text-muted">
                          {formaterHeurePrecise(acces.horodatage)}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-text">
                            {employe ? (
                              `${employe.prenom} ${employe.nom}`
                            ) : (
                              <>
                                Porteur inconnu ·{' '}
                                <Mono titre="UID de la carte présentée">
                                  {acces.carteUid}
                                </Mono>
                              </>
                            )}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-text-dim">
                            {zonesParId.get(acces.zoneId)?.nom ?? 'Zone inconnue'} ·{' '}
                            {formaterRelatif(acces.horodatage, instant)}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-3 pl-[4.5rem] sm:pl-0">
                        <Etiquette ton={autorise ? 'succes' : 'danger'} pastille>
                          {autorise ? 'Autorisé' : 'Refusé'}
                        </Etiquette>
                        <JaugeScore score={acces.scoreIA} />
                      </div>
                    </div>
                  </Rangee>
                );
              })}
            </ul>
          )}
        </Panneau>

        {/* File d'alertes prioritaires */}
        <Panneau
          titre="Alertes à traiter"
          soustitre="Les plus graves, non encore résolues"
          actions={
            <LienBouton
              to="/alertes"
              icone={<ArrowRight className="size-4" aria-hidden="true" />}
            >
              Voir toutes les alertes
            </LienBouton>
          }
          sansPadding
        >
          {alertesATraiter.length === 0 ? (
            <EtatVide
              titre="Aucune alerte en attente"
              message="Le moteur d'analyse comportementale n'a rien signalé qui reste à traiter."
              icone={<ShieldCheck className="size-8" aria-hidden="true" />}
            />
          ) : (
            <ul>
              {alertesATraiter.map((alerte) => {
                const employe = alerte.employeId
                  ? employesParId.get(alerte.employeId)
                  : undefined;

                return (
                  <Rangee key={alerte.id}>
                    <div
                      className={cx(
                        'flex flex-wrap items-start gap-x-3 gap-y-2 border-l-2 px-4 py-3 sm:px-5',
                        BORDURE_GRAVITE[alerte.gravite],
                      )}
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-text">
                          {TYPES_ALERTE[alerte.type].libelle}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-text-dim">
                          {employe
                            ? `${employe.prenom} ${employe.nom}`
                            : 'Porteur non identifié'}{' '}
                          · {formaterRelatif(alerte.horodatage, instant)}
                        </p>
                      </div>
                      <Etiquette ton={TON_GRAVITE[alerte.gravite]} pastille>
                        {LIBELLE_GRAVITE[alerte.gravite]}
                      </Etiquette>
                    </div>
                  </Rangee>
                );
              })}
            </ul>
          )}
        </Panneau>

        {/* Répartition des anomalies */}
        <Panneau titre="Répartition des anomalies" soustitre="Alertes IA par type">
          {repartitionAlertes.length === 0 ? (
            <EtatVide
              titre="Aucune anomalie"
              message="Aucune alerte n'a encore été levée par le moteur d'analyse."
              icone={<Inbox className="size-8" aria-hidden="true" />}
            />
          ) : (
            <BarresAlertes donnees={repartitionAlertes} />
          )}
        </Panneau>

        {/* Occupation des zones */}
        <Panneau
          className="xl:col-span-2"
          titre="Occupation des zones"
          soustitre="Passages et personnes distinctes sur 24 heures"
          sansPadding
        >
          {occupation.length === 0 ? (
            <EtatVide
              titre="Aucune zone configurée"
              message="Déclarez au moins une zone d'accès pour suivre son occupation."
              icone={<DoorOpen className="size-8" aria-hidden="true" />}
            />
          ) : (
            <ul>
              {occupation.map(({ zone, passages24h, refus24h, personnes }) => (
                <Rangee key={zone.id}>
                  <div className="px-4 py-3 sm:px-5">
                    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
                      <p className="min-w-0 truncate text-sm font-medium text-text">
                        {zone.nom}{' '}
                        <span className="font-normal text-text-dim">
                          · {zone.batiment}
                        </span>
                      </p>
                      <NiveauZone
                        niveau={zone.niveauSecurite}
                        libelle={NIVEAUX_SECURITE[zone.niveauSecurite].libelle}
                      />
                    </div>

                    <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-text-dim">
                      <span className="tabular text-text-muted">
                        {formaterNombre(passages24h)} {accorder(passages24h, 'passage')}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular">
                        {formaterNombre(personnes)} {accorder(personnes, 'personne')}
                      </span>
                      {refus24h > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular text-danger">
                            {formaterNombre(refus24h)} refus
                          </span>
                        </>
                      )}
                    </p>

                    {/* Barre relative à la zone la plus fréquentée — les
                        chiffres exacts sont juste au-dessus, elle est donc
                        purement illustrative. */}
                    <div
                      aria-hidden="true"
                      className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-3"
                    >
                      <div
                        className="h-full rounded-full bg-accent transition-all duration-300"
                        style={{
                          width: `${Math.max(2, (passages24h / pointeZone) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                </Rangee>
              ))}
            </ul>
          )}
        </Panneau>

        <Panneau
          className="xl:col-span-3"
          titre="Encaissements internes"
          soustitre="Paiements validés sur les 14 derniers jours"
        >
          <AireMonetique donnees={serieMonetique} />
        </Panneau>
      </div>
    </div>
  );
}
