/**
 * Mon espace — vue personnelle du porteur de carte.
 *
 * Écran ouvert aux trois rôles : chacun y consulte sa propre carte, son
 * porte-monnaie, ses badgeages et ses pointages. Toutes les données
 * affichées sont filtrées sur `session.employeId` — aucun écran de cette
 * page ne donne accès à l'activité d'un autre employé.
 */

import { useMemo, useState } from 'react';
import {
  AlarmClock,
  CalendarCheck,
  Clock,
  CreditCard,
  Info,
  Receipt,
  UserX,
} from 'lucide-react';
import {
  Bouton,
  Etiquette,
  EtatRequete,
  EtatVide,
  Indicateur,
  JaugeScore,
  LigneDefinition,
  Mono,
  NiveauZone,
  Onglets,
  Panneau,
  SourceDonnees,
  Tableau,
  cx,
  type Colonne,
  type TonEtiquette,
} from '@/components/ui';
import { useStore } from '@/store/useStore';
import { useApi } from '@/store/useApi';
import { syntheseEmploye } from '@/store/selectors';
import { evaluerDroitsAcces } from '@/lib/rules';
import { useRequete } from '@/lib/useRequete';
import {
  cartes as cartesApi,
  presence as presenceApi,
  transactions as transactionsApi,
  versPresence,
  versStatutCarte,
  versTransaction,
  type MonCompteApi,
} from '@/lib/api';
import {
  cleJour,
  formaterDate,
  formaterDateHeure,
  formaterDateLongue,
  formaterDuree,
  formaterHeure,
  formaterMontant,
  formaterNombre,
  formaterRelatif,
} from '@/lib/format';
import {
  MOTIFS_REFUS,
  MOTIFS_REFUS_TRANSACTION,
  NIVEAUX_SECURITE,
  POINTS_VENTE,
  TYPES_ALERTE,
  type AccesJournal,
  type Carte,
  type Employe,
  type Presence,
  type StatutCarte,
  type StatutPresence,
  type StatutTransaction,
  type Transaction,
  type TypeTransaction,
} from '@/types';

/* ------------------------------------------------------------------ */
/* Libellés locaux                                                      */
/* ------------------------------------------------------------------ */

const LIBELLES_STATUT_CARTE: Record<StatutCarte, string> = {
  ACTIVE: 'Carte active',
  SUSPENDUE: 'Carte suspendue',
  REVOQUEE: 'Carte révoquée',
  PERDUE: 'Déclarée perdue',
};

const TONS_STATUT_CARTE: Record<StatutCarte, TonEtiquette> = {
  ACTIVE: 'succes',
  SUSPENDUE: 'attention',
  REVOQUEE: 'danger',
  PERDUE: 'danger',
};

const LIBELLES_TYPE_TRANSACTION: Record<TypeTransaction, string> = {
  PAIEMENT: 'Paiement',
  RECHARGE: 'Recharge',
  REMBOURSEMENT: 'Remboursement',
};

const LIBELLES_STATUT_TRANSACTION: Record<StatutTransaction, string> = {
  VALIDEE: 'Validée',
  REFUSEE: 'Refusée',
  EN_ATTENTE: 'En attente',
};

const TONS_STATUT_TRANSACTION: Record<StatutTransaction, TonEtiquette> = {
  VALIDEE: 'succes',
  REFUSEE: 'danger',
  EN_ATTENTE: 'attention',
};

const LIBELLES_PRESENCE: Record<StatutPresence, string> = {
  PRESENT: 'Présent',
  TERMINE: 'Journée terminée',
  ABSENT: 'Absent',
  RETARD: 'En retard',
};

const TONS_PRESENCE: Record<StatutPresence, TonEtiquette> = {
  PRESENT: 'succes',
  TERMINE: 'neutre',
  ABSENT: 'danger',
  RETARD: 'attention',
};

type CleOnglet = 'badgeages' | 'transactions' | 'pointages';

/** Recharges et remboursements créditent le porte-monnaie, les paiements le débitent. */
const estCredit = (transaction: Transaction) => transaction.type !== 'PAIEMENT';

/* ------------------------------------------------------------------ */
/* Carte virtuelle                                                      */
/* ------------------------------------------------------------------ */

/** Pastille de communication sans contact : arcs concentriques. */
function PastilleNfc() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      className="size-7 shrink-0 text-accent/70"
    >
      <circle cx="6" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <path d="M9.5 9a5 5 0 0 1 0 6" />
      <path d="M13 6.5a10 10 0 0 1 0 11" />
      <path d="M16.5 4a15 15 0 0 1 0 16" />
    </svg>
  );
}

/** Motif de puce à contacts, dessiné comme sur une carte à puce réelle. */
function PuceCarte() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 32 24"
      className="h-7 w-9 shrink-0 text-warning/70"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.1"
    >
      <rect
        x="0.6"
        y="0.6"
        width="30.8"
        height="22.8"
        rx="4"
        className="fill-warning/10"
      />
      <path d="M11.5 1v22M20.5 1v22M1 8h10.5M20.5 8h10.5M1 16h10.5M20.5 16h10.5" />
    </svg>
  );
}

/**
 * Variante de `CarteVirtuelle` pour l'espace servi par l'API : le DTO
 * `MonCompteApi` est plus maigre que le modèle de la maquette (pas de
 * niveau d'habilitation, calculé côté client dans le chemin mock à
 * partir de droits qui n'existent pas tels quels côté serveur). Purement
 * décorative — n'influe sur aucune décision d'accès ou de paiement,
 * lus par ailleurs sur les vraies routes de l'API.
 */
function CarteVirtuelleDistante({
  carte,
  matricule,
  nomAffiche,
}: {
  carte: MonCompteApi;
  matricule: string;
  nomAffiche: string;
}) {
  const statut = versStatutCarte(carte.statut);
  return (
    <div
      className={cx(
        'relative flex aspect-[1.6/1] w-full max-w-sm flex-col justify-between overflow-hidden',
        'rounded-xl border border-accent/20 bg-gradient-to-br from-surface-2 to-surface',
        'p-4 shadow-raised sm:p-5',
      )}
    >
      <div aria-hidden="true" className="absolute inset-0 bg-grid opacity-40" />
      <div
        aria-hidden="true"
        className="absolute -top-20 -right-20 size-52 rounded-full bg-accent/8 blur-2xl"
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.6875rem] font-semibold tracking-wider text-text-dim uppercase">
            Smart Factory
          </p>
          <p className="truncate text-xs text-text-muted">{carte.type_carte}</p>
        </div>
        <PastilleNfc />
      </div>

      <div className="relative flex items-center gap-3">
        <PuceCarte />
        <Mono titre={`Identifiant de puce ${carte.uid}`} className="tracking-[0.3em] text-text">
          {carte.uid}
        </Mono>
      </div>

      <div className="relative flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-text">{nomAffiche}</p>
          <p className="mt-0.5 text-[0.6875rem] text-text-dim">
            Matricule <Mono className="text-text-dim">{matricule}</Mono>
            {carte.date_expiration && (
              <>
                {' '}
                · Expire le <span className="tabular">{formaterDate(carte.date_expiration)}</span>
              </>
            )}
          </p>
        </div>
        <Etiquette ton={TONS_STATUT_CARTE[statut]} pastille>
          {LIBELLES_STATUT_CARTE[statut]}
        </Etiquette>
      </div>
    </div>
  );
}

function CarteVirtuelle({ carte, employe }: { carte: Carte; employe: Employe }) {
  return (
    <div
      className={cx(
        'relative flex aspect-[1.6/1] w-full max-w-sm flex-col justify-between overflow-hidden',
        'rounded-xl border border-accent/20 bg-gradient-to-br from-surface-2 to-surface',
        'p-4 shadow-raised sm:p-5',
      )}
    >
      <div aria-hidden="true" className="absolute inset-0 bg-grid opacity-40" />
      <div
        aria-hidden="true"
        className="absolute -top-20 -right-20 size-52 rounded-full bg-accent/8 blur-2xl"
      />

      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.6875rem] font-semibold tracking-wider text-text-dim uppercase">
            Smart Factory
          </p>
          <p className="truncate text-xs text-text-muted">Carte employé RFID/NFC</p>
        </div>
        <PastilleNfc />
      </div>

      <div className="relative flex items-center gap-3">
        <PuceCarte />
        <Mono titre={`Identifiant de puce ${carte.uid}`} className="tracking-[0.3em] text-text">
          {carte.uid}
        </Mono>
      </div>

      <div className="relative flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-text">
            {employe.prenom} {employe.nom}
          </p>
          <p className="mt-0.5 text-[0.6875rem] text-text-dim">
            Expire le <span className="tabular">{formaterDate(carte.dateExpiration)}</span>
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <Etiquette ton={TONS_STATUT_CARTE[carte.statut]} pastille>
            {LIBELLES_STATUT_CARTE[carte.statut]}
          </Etiquette>
          <NiveauZone
            niveau={carte.niveauHabilitation}
            libelle={NIVEAUX_SECURITE[carte.niveauHabilitation].libelle}
          />
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Espace personnel servi par l'API                                     */
/* ------------------------------------------------------------------ */

/**
 * Vue du porteur telle que le serveur la connaît, assemblée à partir des
 * trois routes de lecture qui lui sont réservées : `GET /cartes/moi`,
 * `GET /transactions/moi` et `GET /presence/moi`.
 *
 * En lecture seule, délibérément : pointer se fait carte en main devant
 * un lecteur, pas depuis un navigateur.
 *
 * Aucune ne prend d'identifiant en paramètre — toutes filtrent sur le
 * porteur du jeton. C'est ce qui garantit qu'un employé ne peut pas lire
 * la carte d'un autre en changeant un numéro dans l'URL.
 *
 * Le modèle du serveur est plus maigre que celui de la maquette : ni
 * plafond journalier, ni habilitation par zone, ni score d'anomalie. Cet
 * écran montre ce qui existe, et rien de plus.
 */
function EspaceDistant() {
  const matricule = useApi((etat) => etat.utilisateur?.matricule ?? '—');
  const idEmploye = useApi((etat) => etat.utilisateur?.idEmploye ?? 0);
  const prenom = useApi((etat) => etat.utilisateur?.prenom ?? '');
  const nom = useApi((etat) => etat.utilisateur?.nom ?? '');
  const nomAffiche = prenom || nom ? `${prenom} ${nom}`.trim() : matricule;
  const requeteCarte = useRequete((signal) => cartesApi.maCarte(signal), []);
  const requeteTransactions = useRequete((signal) => transactionsApi.mesTransactions(signal), []);
  const requetePointages = useRequete((signal) => presenceApi.mesPointages(signal), []);

  const carte = requeteCarte.donnees;
  const lignesTransactions = useMemo(
    () =>
      (requeteTransactions.donnees ?? []).map((dto) =>
        versTransaction(dto, carte?.uid ?? '—', String(idEmploye)),
      ),
    [requeteTransactions.donnees, carte?.uid, idEmploye],
  );
  const lignesPointages = useMemo(
    () => (requetePointages.donnees ?? []).map((dto) => versPresence(dto, String(idEmploye))),
    [requetePointages.donnees, idEmploye],
  );

  // Le serveur n'expose pas d'état de pointage : c'est l'absence d'heure
  // de sortie sur le dernier enregistrement qui dit si la journée court.
  const sessionOuverte = lignesPointages.some((p) => p.heureSortie === null);

  const colonnesTransactions: Array<Colonne<Transaction>> = [
    {
      cle: 'horodatage',
      entete: 'Horodatage',
      largeur: '11rem',
      valeurTri: (t) => t.horodatage,
      rendu: (t) => (
        <span className="tabular whitespace-nowrap text-text">
          {formaterDateHeure(t.horodatage)}
        </span>
      ),
    },
    {
      cle: 'type',
      entete: 'Type',
      valeurTri: (t) => t.type,
      rendu: (t) => (
        <Etiquette ton={estCredit(t) ? 'succes' : 'neutre'}>
          {LIBELLES_TYPE_TRANSACTION[t.type]}
        </Etiquette>
      ),
    },
    {
      cle: 'terminal',
      entete: 'Terminal',
      secondaire: true,
      valeurTri: (t) => t.terminalId,
      rendu: (t) => <Mono className="text-text-muted">{t.terminalId}</Mono>,
    },
    {
      cle: 'montant',
      entete: 'Montant',
      aligne: 'droite',
      valeurTri: (t) => t.montant,
      rendu: (t) => (
        <span
          className={cx('tabular font-medium', estCredit(t) ? 'text-success' : 'text-text')}
        >
          {estCredit(t) ? '+' : '−'} {formaterMontant(t.montant)}
        </span>
      ),
    },
    {
      cle: 'solde',
      entete: 'Solde après',
      aligne: 'droite',
      secondaire: true,
      valeurTri: (t) => t.soldeApres,
      rendu: (t) => (
        <span className="tabular text-text-muted">{formaterMontant(t.soldeApres)}</span>
      ),
    },
    {
      cle: 'statut',
      entete: 'Statut',
      valeurTri: (t) => t.statut,
      rendu: (t) => (
        <Etiquette ton={TONS_STATUT_TRANSACTION[t.statut]}>
          {LIBELLES_STATUT_TRANSACTION[t.statut]}
        </Etiquette>
      ),
    },
  ];

  const colonnesPointages: Array<Colonne<Presence>> = [
    {
      cle: 'date',
      entete: 'Journée',
      largeur: '10rem',
      valeurTri: (p) => p.date,
      rendu: (p) => <span className="tabular text-text">{formaterDate(p.date)}</span>,
    },
    {
      cle: 'entree',
      entete: 'Entrée',
      aligne: 'droite',
      valeurTri: (p) => p.heureEntree ?? '',
      rendu: (p) => (
        <span className="tabular text-text-muted">
          {p.heureEntree ? formaterHeure(p.heureEntree) : '—'}
        </span>
      ),
    },
    {
      cle: 'sortie',
      entete: 'Sortie',
      aligne: 'droite',
      valeurTri: (p) => p.heureSortie ?? '',
      rendu: (p) => (
        <span className="tabular text-text-muted">
          {p.heureSortie ? formaterHeure(p.heureSortie) : '—'}
        </span>
      ),
    },
    {
      cle: 'duree',
      entete: 'Durée',
      aligne: 'droite',
      valeurTri: (p) => p.dureeMinutes ?? 0,
      rendu: (p) => <span className="tabular text-text">{formaterDuree(p.dureeMinutes)}</span>,
    },
    {
      cle: 'statut',
      entete: 'Statut',
      valeurTri: (p) => p.statut,
      rendu: (p) => (
        <Etiquette ton={TONS_PRESENCE[p.statut]}>{LIBELLES_PRESENCE[p.statut]}</Etiquette>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <Panneau
        titre={`Compte ${matricule}`}
        soustitre="Données servies par l’API — filtrées sur le porteur du jeton"
        actions={<SourceDonnees distante detail="lecture seule" />}
      >
        <EtatRequete
          chargement={requeteCarte.chargement}
          erreur={requeteCarte.erreur}
          onReessayer={requeteCarte.recharger}
          hauteurSquelette="h-32"
        >
          {carte && (
            <div className="grid gap-4 lg:grid-cols-[24rem_1fr]">
              {/* Purement visuelle : n'entre dans aucune décision d'accès
                  ou de paiement, toutes tranchées côté serveur sur les
                  vraies routes de l'API (cf. commentaire du composant). */}
              <CarteVirtuelleDistante carte={carte} matricule={matricule} nomAffiche={nomAffiche} />

              <div className="grid gap-4 sm:grid-cols-2">
                <Indicateur
                  libelle="Solde du porte-monnaie"
                  valeur={formaterMontant(carte.solde)}
                  detail={`Carte n° ${carte.id_carte}`}
                  icone={<CreditCard className="size-4" aria-hidden="true" />}
                  ton={carte.solde > 0 ? 'succes' : 'attention'}
                />
                <div className="rounded-card border border-border bg-surface p-4 shadow-raised">
                  <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
                    Pointage
                  </p>
                  <p className="mt-2 flex items-center gap-1.5 text-sm text-text">
                    <Clock className="size-4 shrink-0 text-text-dim" aria-hidden="true" />
                    {sessionOuverte ? 'Journée en cours' : 'Aucune journée ouverte'}
                  </p>
                  {/* Le pointage se fait carte en main, devant un lecteur : il
                      n'a plus de bouton ici. Se pointer depuis un navigateur
                      vidait de son sens un système de badge. */}
                  <p className="mt-2 text-xs leading-relaxed text-text-dim">
                    Présentez votre carte à un lecteur pour pointer. Le simulateur de
                    terminal permet de rejouer l’opération.
                  </p>
                </div>
              </div>
            </div>
          )}
        </EtatRequete>
      </Panneau>

      <Panneau
        titre="Mes transactions"
        soustitre="GET /transactions/moi — cinquante dernières opérations"
        sansPadding
        actions={
          <Bouton taille="sm" variante="fantome" onClick={requeteTransactions.recharger}>
            Actualiser
          </Bouton>
        }
      >
        <EtatRequete
          chargement={requeteTransactions.chargement}
          erreur={requeteTransactions.erreur}
          onReessayer={requeteTransactions.recharger}
        >
          <Tableau
            colonnes={colonnesTransactions}
            lignes={lignesTransactions}
            cleLigne={(t) => t.id}
            legende="Mes transactions enregistrées par le serveur"
            triInitial={{ cle: 'horodatage', sens: 'desc' }}
            videTitre="Aucune transaction"
            videMessage="Le serveur n’a enregistré aucune opération sur cette carte."
          />
        </EtatRequete>
      </Panneau>

      <Panneau
        titre="Mes pointages"
        soustitre="GET /presence/moi — l’heure de sortie manquante signale une journée ouverte"
        sansPadding
      >
        <EtatRequete
          chargement={requetePointages.chargement}
          erreur={requetePointages.erreur}
          onReessayer={requetePointages.recharger}
        >
          <Tableau
            colonnes={colonnesPointages}
            lignes={lignesPointages}
            cleLigne={(p) => p.id}
            legende="Mes pointages enregistrés par le serveur"
            triInitial={{ cle: 'date', sens: 'desc' }}
            videTitre="Aucun pointage"
            videMessage="Utilisez le bouton de pointage pour ouvrir votre première journée."
          />
        </EtatRequete>
      </Panneau>
    </div>
  );
}

export default function MonEspace() {
  const session = useStore((etat) => etat.session);
  const employes = useStore((etat) => etat.employes);
  const cartes = useStore((etat) => etat.cartes);
  const zones = useStore((etat) => etat.zones);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const transactions = useStore((etat) => etat.transactions);
  const presences = useStore((etat) => etat.presences);
  const alertes = useStore((etat) => etat.alertes);
  const connecteApi = useApi((etat) => etat.jeton !== null);

  const [onglet, setOnglet] = useState<CleOnglet>('badgeages');

  // Les habilitations sont évaluées à une heure ouvrée de référence (10 h)
  // et non à l'instant présent : la liste décrit des *droits*, pas l'état
  // d'ouverture des portes au moment où la page est consultée.
  const referenceHoraire = useMemo(() => {
    const date = new Date();
    date.setHours(10, 0, 0, 0);
    return date;
  }, []);

  const employeId = session?.employeId ?? null;
  const employe = employes.find((e) => e.id === employeId) ?? null;
  const carte = cartes.find((c) => c.employeId === employeId) ?? null;

  // Une session ouverte par l'API désigne un compte de la base, qui n'a
  // aucune fiche dans le jeu de données local : c'est au serveur de dire
  // ce que cet employé possède, pas à la maquette de le deviner.
  if (!employe && connecteApi) return <EspaceDistant />;

  if (!employe) {
    return (
      <Panneau titre="Mon espace">
        <EtatVide
          titre="Profil introuvable"
          message="La fiche employé rattachée à cette session n’a pas pu être chargée. Reconnectez-vous ou contactez l’administrateur sécurité."
          icone={<UserX className="size-8" aria-hidden="true" />}
        />
      </Panneau>
    );
  }

  const synthese = syntheseEmploye(
    employe.id,
    presences,
    transactions,
    accesJournal,
    alertes,
  );

  const mesAcces = accesJournal.filter((a) => a.employeId === employe.id);
  const mesTransactions = transactions.filter((t) => t.employeId === employe.id);
  const mesPointages = presences.filter((p) => p.employeId === employe.id);
  const mesAlertes = alertes.filter(
    (a) =>
      a.employeId === employe.id && (a.statut === 'NOUVELLE' || a.statut === 'EN_COURS'),
  );

  // Cumul des paiements validés du jour : c'est lui que le terminal
  // confronte au plafond journalier avant d'accepter un débit.
  const aujourdhui = cleJour(new Date());
  const cumulJour = carte
    ? mesTransactions
        .filter(
          (t) =>
            t.type === 'PAIEMENT' &&
            t.statut === 'VALIDEE' &&
            cleJour(t.horodatage) === aujourdhui,
        )
        .reduce((somme, t) => somme + t.montant, 0)
    : 0;

  const partPlafond =
    carte && carte.plafondJournalier > 0
      ? (cumulJour / carte.plafondJournalier) * 100
      : 0;

  const couleurPlafond =
    partPlafond > 90 ? 'bg-danger' : partPlafond > 75 ? 'bg-warning' : 'bg-success';

  const messagePlafond =
    partPlafond > 90
      ? 'Plafond presque atteint : un prochain paiement risque d’être refusé.'
      : partPlafond > 75
        ? 'Consommation élevée — il reste peu de marge avant le plafond du jour.'
        : 'Marge confortable avant le plafond du jour.';

  // Droits statiques de la carte sur chaque zone, hors analyse comportementale.
  const habilitations = zones
    .map((zone) => ({
      zone,
      decision: evaluerDroitsAcces(carte, employe, zone, referenceHoraire),
    }))
    .sort((a, b) => {
      if (a.decision.autorise !== b.decision.autorise) return a.decision.autorise ? -1 : 1;
      return a.zone.nom.localeCompare(b.zone.nom, 'fr');
    });

  const nbAutorisees = habilitations.filter((h) => h.decision.autorise).length;

  const nomZone = (zoneId: string) => zones.find((z) => z.id === zoneId)?.nom ?? zoneId;

  /* ---------------------------------------------------------------- */
  /* Colonnes des trois tableaux                                       */
  /* ---------------------------------------------------------------- */

  const colonnesAcces: Array<Colonne<AccesJournal>> = [
    {
      cle: 'horodatage',
      entete: 'Horodatage',
      largeur: '11rem',
      valeurTri: (l) => l.horodatage,
      rendu: (l) => (
        <span className="tabular whitespace-nowrap text-text">
          {formaterDateHeure(l.horodatage)}
        </span>
      ),
    },
    {
      cle: 'zone',
      entete: 'Zone',
      valeurTri: (l) => nomZone(l.zoneId),
      rendu: (l) => {
        const zone = zones.find((z) => z.id === l.zoneId);
        return (
          <span className="block min-w-0">
            <span className="block truncate text-text">{zone?.nom ?? l.zoneId}</span>
            <span className="block truncate text-xs text-text-dim">
              {zone?.batiment ?? '—'} · lecteur {l.lecteurId}
            </span>
          </span>
        );
      },
    },
    {
      cle: 'sens',
      entete: 'Sens',
      secondaire: true,
      largeur: '6rem',
      valeurTri: (l) => l.sens,
      rendu: (l) => (l.sens === 'ENTREE' ? 'Entrée' : 'Sortie'),
    },
    {
      cle: 'resultat',
      entete: 'Résultat',
      valeurTri: (l) => l.resultat,
      rendu: (l) => (
        <span className="flex flex-col items-start gap-1">
          <Etiquette ton={l.resultat === 'AUTORISE' ? 'succes' : 'danger'} pastille>
            {l.resultat === 'AUTORISE' ? 'Autorisé' : 'Refusé'}
          </Etiquette>
          {l.motifRefus && (
            <span className="text-xs text-text-dim">{MOTIFS_REFUS[l.motifRefus]}</span>
          )}
        </span>
      ),
    },
    {
      cle: 'score',
      entete: 'Score IA',
      aligne: 'droite',
      largeur: '9rem',
      valeurTri: (l) => l.scoreIA,
      rendu: (l) => <JaugeScore score={l.scoreIA} className="justify-end" />,
    },
  ];

  const colonnesTransactions: Array<Colonne<Transaction>> = [
    {
      cle: 'horodatage',
      entete: 'Horodatage',
      largeur: '11rem',
      valeurTri: (l) => l.horodatage,
      rendu: (l) => (
        <span className="tabular whitespace-nowrap text-text">
          {formaterDateHeure(l.horodatage)}
        </span>
      ),
    },
    {
      cle: 'libelle',
      entete: 'Libellé',
      valeurTri: (l) => l.libelle,
      rendu: (l) => (
        <span className="block min-w-0">
          <span className="block truncate text-text">{l.libelle}</span>
          <Mono className="block truncate text-text-dim">{l.reference}</Mono>
        </span>
      ),
    },
    {
      cle: 'pointVente',
      entete: 'Point de vente',
      secondaire: true,
      valeurTri: (l) => POINTS_VENTE[l.pointVente],
      rendu: (l) => (
        <span className="text-text-muted">{POINTS_VENTE[l.pointVente]}</span>
      ),
    },
    {
      cle: 'type',
      entete: 'Type',
      largeur: '8rem',
      valeurTri: (l) => l.type,
      rendu: (l) => (
        <Etiquette ton={estCredit(l) ? 'info' : 'neutre'}>
          {LIBELLES_TYPE_TRANSACTION[l.type]}
        </Etiquette>
      ),
    },
    {
      cle: 'montant',
      entete: 'Montant',
      aligne: 'droite',
      valeurTri: (l) => (estCredit(l) ? l.montant : -l.montant),
      rendu: (l) => (
        <span
          className={cx(
            'font-medium tabular whitespace-nowrap',
            estCredit(l) ? 'text-success' : 'text-text',
          )}
        >
          {estCredit(l) ? '+' : '−'} {formaterMontant(l.montant)}
        </span>
      ),
    },
    {
      cle: 'soldeApres',
      entete: 'Solde après',
      aligne: 'droite',
      secondaire: true,
      valeurTri: (l) => l.soldeApres,
      rendu: (l) => (
        <span className="tabular whitespace-nowrap text-text-muted">
          {formaterMontant(l.soldeApres)}
        </span>
      ),
    },
    {
      cle: 'statut',
      entete: 'Statut',
      valeurTri: (l) => l.statut,
      rendu: (l) => (
        <span className="flex flex-col items-start gap-1">
          <Etiquette ton={TONS_STATUT_TRANSACTION[l.statut]} pastille>
            {LIBELLES_STATUT_TRANSACTION[l.statut]}
          </Etiquette>
          {l.motifRefus && (
            <span className="text-xs text-text-dim">
              {MOTIFS_REFUS_TRANSACTION[l.motifRefus]}
            </span>
          )}
        </span>
      ),
    },
  ];

  const colonnesPointages: Array<Colonne<Presence>> = [
    {
      cle: 'date',
      entete: 'Date',
      valeurTri: (l) => l.date,
      rendu: (l) => (
        <span className="inline-block whitespace-nowrap text-text first-letter:uppercase">
          {formaterDateLongue(l.date)}
        </span>
      ),
    },
    {
      cle: 'entree',
      entete: 'Entrée',
      aligne: 'droite',
      largeur: '7rem',
      valeurTri: (l) => l.heureEntree ?? '',
      rendu: (l) => (
        <span className="tabular">
          {l.heureEntree ? formaterHeure(l.heureEntree) : '—'}
        </span>
      ),
    },
    {
      cle: 'sortie',
      entete: 'Sortie',
      aligne: 'droite',
      largeur: '7rem',
      valeurTri: (l) => l.heureSortie ?? '',
      rendu: (l) => (
        <span className="tabular">
          {l.heureSortie ? formaterHeure(l.heureSortie) : '—'}
        </span>
      ),
    },
    {
      cle: 'duree',
      entete: 'Durée',
      aligne: 'droite',
      largeur: '7rem',
      valeurTri: (l) => l.dureeMinutes ?? 0,
      rendu: (l) => <span className="tabular text-text">{formaterDuree(l.dureeMinutes)}</span>,
    },
    {
      cle: 'retard',
      entete: 'Retard',
      aligne: 'droite',
      secondaire: true,
      largeur: '8rem',
      valeurTri: (l) => l.retardMinutes,
      rendu: (l) =>
        l.retardMinutes > 0 ? (
          <Etiquette ton="attention">+{l.retardMinutes} min</Etiquette>
        ) : (
          <span className="text-text-dim">—</span>
        ),
    },
    {
      cle: 'statut',
      entete: 'Statut',
      largeur: '11rem',
      valeurTri: (l) => l.statut,
      rendu: (l) => (
        <Etiquette ton={TONS_PRESENCE[l.statut]} pastille>
          {LIBELLES_PRESENCE[l.statut]}
        </Etiquette>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* ---------- Carte virtuelle et porte-monnaie ---------- */}
      {carte ? (
        <div className="grid gap-4 lg:grid-cols-[24rem_1fr]">
          <CarteVirtuelle carte={carte} employe={employe} />

          <Panneau
            titre="Porte-monnaie électronique"
            soustitre="Le plafond journalier se réinitialise chaque nuit à minuit."
          >
            <p className="text-xs font-medium tracking-wide text-text-muted uppercase">
              Solde disponible
            </p>
            <p className="mt-1 text-4xl font-semibold tabular text-text">
              {formaterMontant(carte.solde)}
            </p>

            <dl className="mt-4">
              <LigneDefinition libelle="Plafond journalier">
                <span className="tabular">{formaterMontant(carte.plafondJournalier)}</span>
              </LigneDefinition>
              <LigneDefinition libelle="Dépensé aujourd’hui">
                <span className="tabular">{formaterMontant(cumulJour)}</span>
              </LigneDefinition>
              <LigneDefinition libelle="Encore disponible sous plafond">
                <span className="tabular">
                  {formaterMontant(Math.max(0, carte.plafondJournalier - cumulJour))}
                </span>
              </LigneDefinition>
            </dl>

            <div className="mt-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-xs font-medium text-text-muted">
                  Plafond journalier consommé
                </p>
                <p className="text-xs font-medium tabular text-text">
                  {Math.round(partPlafond)} %
                </p>
              </div>
              <div
                role="meter"
                aria-valuenow={Math.round(partPlafond)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Part du plafond journalier déjà consommée"
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-3"
              >
                <div
                  className={cx(
                    'h-full rounded-full transition-all duration-300',
                    couleurPlafond,
                  )}
                  style={{ width: `${Math.min(100, Math.max(2, partPlafond))}%` }}
                />
              </div>
              <p className="mt-1.5 text-xs text-text-dim">{messagePlafond}</p>
            </div>
          </Panneau>
        </div>
      ) : (
        <Panneau titre="Ma carte">
          <EtatVide
            titre="Aucune carte ne vous est rattachée"
            message="Votre carte employé n’a pas encore été émise. Rapprochez-vous du service sécurité pour obtenir votre badge RFID/NFC et activer votre porte-monnaie électronique."
            icone={<CreditCard className="size-8" aria-hidden="true" />}
          />
        </Panneau>
      )}

      {/* ---------- Synthèse individuelle ---------- */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Heures du mois"
          valeur={formaterNombre(synthese.heuresMois)}
          unite="h"
          detail="Temps de présence cumulé sur 30 jours"
          icone={<Clock className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Présences du mois"
          valeur={synthese.presencesMois}
          unite={synthese.presencesMois > 1 ? 'journées' : 'journée'}
          detail="Journées pointées sur 30 jours"
          icone={<CalendarCheck className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Retards"
          valeur={synthese.retardsMois}
          unite={synthese.retardsMois > 1 ? 'retards' : 'retard'}
          detail="Arrivées après l’heure de prise de poste"
          ton={synthese.retardsMois > 0 ? 'attention' : 'succes'}
          icone={<AlarmClock className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Dépenses du mois"
          valeur={formaterMontant(synthese.depensesMois)}
          detail="Paiements validés sur 30 jours"
          icone={<Receipt className="size-4" aria-hidden="true" />}
        />
      </div>

      {/* ---------- Historique personnel ---------- */}
      <Panneau sansPadding>
        <div className="px-2 pt-2 sm:px-3 sm:pt-3">
          <Onglets
            onglets={[
              { cle: 'badgeages', libelle: 'Mes badgeages', compteur: mesAcces.length },
              {
                cle: 'transactions',
                libelle: 'Mes transactions',
                compteur: mesTransactions.length,
              },
              { cle: 'pointages', libelle: 'Mes pointages', compteur: mesPointages.length },
            ]}
            actif={onglet}
            onChange={setOnglet}
            label="Historique personnel"
          />
        </div>

        {onglet === 'badgeages' && (
          <Tableau
            colonnes={colonnesAcces}
            lignes={mesAcces}
            cleLigne={(l) => l.id}
            legende="Mes badgeages : horodatage, zone, sens de passage, résultat et score d’anomalie"
            triInitial={{ cle: 'horodatage', sens: 'desc' }}
            parPage={10}
            videTitre="Aucun badgeage enregistré"
            videMessage="Votre carte n’a encore été présentée à aucun lecteur du site."
          />
        )}

        {onglet === 'transactions' && (
          <Tableau
            colonnes={colonnesTransactions}
            lignes={mesTransactions}
            cleLigne={(l) => l.id}
            legende="Mes transactions : horodatage, libellé, point de vente, type, montant, solde et statut"
            triInitial={{ cle: 'horodatage', sens: 'desc' }}
            parPage={10}
            videTitre="Aucune opération sur le porte-monnaie"
            videMessage="Aucun paiement ni rechargement n’a encore été enregistré sur votre carte."
          />
        )}

        {onglet === 'pointages' && (
          <Tableau
            colonnes={colonnesPointages}
            lignes={mesPointages}
            cleLigne={(l) => l.id}
            legende="Mes pointages : date, heures d’entrée et de sortie, durée travaillée, retard et statut"
            triInitial={{ cle: 'date', sens: 'desc' }}
            parPage={10}
            videTitre="Aucun pointage enregistré"
            videMessage="Les pointages sont créés automatiquement lors de votre premier badgeage à l’accueil."
          />
        )}
      </Panneau>

      {/* ---------- Habilitations ---------- */}
      <Panneau
        titre="Mes habilitations"
        soustitre={`${nbAutorisees} zone${nbAutorisees > 1 ? 's' : ''} accessible${
          nbAutorisees > 1 ? 's' : ''
        } sur ${zones.length} avec votre carte actuelle`}
      >
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {habilitations.map(({ zone, decision }) => (
            <li
              key={zone.id}
              className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-2 p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <Etiquette ton={decision.autorise ? 'succes' : 'neutre'} pastille>
                  {zone.nom}
                </Etiquette>
                <span className="text-xs text-text-dim">{zone.batiment}</span>
              </div>
              <p className="text-xs text-text-dim">
                {decision.autorise
                  ? `Accès autorisé — niveau ${zone.niveauSecurite} ${
                      NIVEAUX_SECURITE[zone.niveauSecurite].libelle
                    }, ouverture ${zone.ouvertureDebut}–${zone.ouvertureFin}`
                  : decision.motif
                    ? MOTIFS_REFUS[decision.motif]
                    : 'Accès refusé'}
              </p>
            </li>
          ))}
        </ul>

        <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-text-dim">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Cette liste décrit les droits attachés à votre carte, évalués pour une
            journée ouvrée type. L’accès réel dépend aussi de l’horaire d’ouverture
            de la zone au moment où vous badgez et de l’analyse comportementale du
            moteur IA : une zone indiquée comme accessible peut être refusée hors
            des heures d’ouverture, ou si le score d’anomalie du badgeage dépasse le
            seuil de blocage.
          </span>
        </p>
      </Panneau>

      {/* ---------- Signalements en cours ---------- */}
      {mesAlertes.length > 0 && (
        <Panneau
          titre="Signalements vous concernant"
          soustitre={`${mesAlertes.length} événement${
            mesAlertes.length > 1 ? 's' : ''
          } en cours d’examen`}
        >
          <p className="mb-4 flex items-start gap-2 text-sm leading-relaxed text-text-muted">
            <Info className="mt-0.5 size-4 shrink-0 text-text-dim" aria-hidden="true" />
            <span>
              Le moteur d’analyse a relevé les événements ci-dessous pour
              vérification. Un signalement ne constitue pas un manquement : il
              déclenche simplement un contrôle par l’administrateur sécurité, qui le
              classe ensuite comme confirmé ou comme faux positif.
            </span>
          </p>

          <ul className="flex flex-col gap-3">
            {mesAlertes.map((alerte) => (
              <li
                key={alerte.id}
                className="rounded-lg border border-border bg-surface-2 p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Etiquette ton="ia" pastille>
                    {TYPES_ALERTE[alerte.type].libelle}
                  </Etiquette>
                  <span className="text-xs tabular text-text-dim">
                    {formaterRelatif(alerte.horodatage)} ·{' '}
                    {formaterDateHeure(alerte.horodatage)}
                  </span>
                </div>

                <p className="mt-2 text-sm text-text">
                  {TYPES_ALERTE[alerte.type].description}
                  {alerte.zoneId && ` — zone ${nomZone(alerte.zoneId)}`}
                </p>

                {alerte.facteurs.length > 0 && (
                  <ul className="mt-2 flex flex-col gap-1">
                    {alerte.facteurs.map((facteur) => (
                      <li key={facteur} className="text-xs leading-relaxed text-text-dim">
                        · {facteur}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </Panneau>
      )}
    </div>
  );
}
