/**
 * Suivi RH des pointages.
 *
 * Les présences ne sont pas saisies à la main : elles découlent des
 * badgeages autorisés à l'accueil (zone de niveau 1). Cet écran restitue
 * donc la lecture métier d'un flux déjà journalisé — jour par jour pour la
 * journée en cours, agrégé par employé sur les périodes plus longues.
 */

import { useMemo, useState } from 'react';
import {
  AlarmClock,
  CalendarCheck2,
  RotateCcw,
  SearchX,
  UserCheck,
  UserX,
} from 'lucide-react';
import {
  Avatar,
  Bouton,
  EtatVide,
  Etiquette,
  Indicateur,
  LigneDefinition,
  Liste,
  Mono,
  Onglets,
  Panneau,
  Recherche,
  Tableau,
  Tiroir,
  cx,
  type Colonne,
  type TonEtiquette,
} from '@/components/ui';
import { useStore } from '@/store/useStore';
import type { Employe, Presence as Pointage, Service, StatutPresence } from '@/types';
import { SERVICES } from '@/types';
import {
  cleJour,
  formaterDateLongue,
  formaterDuree,
  formaterHeure,
  formaterNombre,
  initiales,
} from '@/lib/format';

/* ------------------------------------------------------------------ */
/* Constantes locales                                                   */
/* ------------------------------------------------------------------ */

type ClePeriode = 'jour' | '7j' | '30j';

const PERIODES: Array<{ cle: ClePeriode; libelle: string; jours: number }> = [
  { cle: 'jour', libelle: "Aujourd'hui", jours: 1 },
  { cle: '7j', libelle: '7 derniers jours', jours: 7 },
  { cle: '30j', libelle: '30 derniers jours', jours: 30 },
];

const STATUTS: Record<StatutPresence, { libelle: string; ton: TonEtiquette }> = {
  PRESENT: { libelle: 'Présent', ton: 'succes' },
  TERMINE: { libelle: 'Poste terminé', ton: 'info' },
  ABSENT: { libelle: 'Absent', ton: 'danger' },
  RETARD: { libelle: 'En retard', ton: 'attention' },
};

const ORDRE_STATUTS: StatutPresence[] = ['PRESENT', 'TERMINE', 'ABSENT', 'RETARD'];

/** Synthèse d'un employé sur la période retenue. */
interface AgregatEmploye {
  employe: Employe;
  /** Journées de la période, de la plus récente à la plus ancienne. */
  journal: Pointage[];
  joursTravailles: number;
  /** Journées dont le poste est clos : seules celles-ci portent une durée. */
  joursMesures: number;
  minutesTotal: number;
  moyenneMinutes: number;
  retards: number;
  absences: number;
  tauxAssiduite: number;
}

/* ------------------------------------------------------------------ */
/* Utilitaires locaux                                                   */
/* ------------------------------------------------------------------ */

/**
 * « 2026-07-18 » → ISO à minuit **locale**.
 * `new Date('2026-07-18')` serait interprété en UTC et afficherait la
 * veille dans tous les fuseaux situés à l'ouest de Greenwich.
 */
const isoDepuisJour = (jour: string) => new Date(`${jour}T00:00:00`).toISOString();

const pourcentage = (partie: number, total: number) =>
  total === 0 ? 0 : (partie / total) * 100;

/** Barre de progression CSS : le chiffre porte le sens, jamais la couleur seule. */
function BarreTaux({ valeur }: { valeur: number }) {
  const arrondi = Math.round(valeur);
  const couleur =
    arrondi >= 95 ? 'bg-success' : arrondi >= 85 ? 'bg-warning' : 'bg-danger';

  return (
    <div className="flex items-center justify-end gap-2">
      <div
        role="meter"
        aria-valuenow={arrondi}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`Taux d'assiduité ${arrondi} %`}
        className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-3"
      >
        <div
          className={cx('h-full rounded-full transition-all duration-300', couleur)}
          style={{ width: `${Math.max(2, arrondi)}%` }}
        />
      </div>
      <span className="w-12 text-right text-sm tabular text-text">{arrondi} %</span>
    </div>
  );
}

function Totaux({ libelle, valeur }: { libelle: string; valeur: string | number }) {
  return (
    <div className="rounded-lg border border-border bg-surface-2 p-3">
      <p className="text-xs text-text-dim">{libelle}</p>
      <p className="mt-0.5 text-lg font-semibold tabular text-text">{valeur}</p>
    </div>
  );
}

function CelluleEmploye({ employe }: { employe: Employe }) {
  return (
    <div className="flex items-center gap-2.5">
      <Avatar initiales={initiales(employe.prenom, employe.nom)} taille="sm" />
      <div className="min-w-0">
        <span className="block truncate text-sm font-medium text-text">
          {employe.prenom} {employe.nom}
        </span>
        <Mono className="block text-text-dim">{employe.matricule}</Mono>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

export default function Presence() {
  const presences = useStore((etat) => etat.presences);
  const employes = useStore((etat) => etat.employes);

  const [periode, setPeriode] = useState<ClePeriode>('jour');
  const [recherche, setRecherche] = useState('');
  const [service, setService] = useState<Service | 'tous'>('tous');
  const [statut, setStatut] = useState<StatutPresence | 'tous'>('tous');
  const [employeSelectionne, setEmployeSelectionne] = useState<string | null>(null);

  // Ancre temporelle figée à l'ouverture de l'écran : les agrégations
  // restent stables tant que l'utilisateur ne change pas de période.
  const [ancre] = useState(() => Date.now());

  const employesParId = useMemo(
    () => new Map(employes.map((employe) => [employe.id, employe])),
    [employes],
  );

  /* -- Périmètre temporel --------------------------------------------- */

  // Comparaison sur les clés « AAAA-MM-JJ » plutôt que sur des dates :
  // aucun risque de décalage de fuseau ni d'heure d'été.
  const joursPeriode = useMemo(() => {
    const nombre = PERIODES.find((p) => p.cle === periode)?.jours ?? 1;
    const cles = new Set<string>();
    for (let recul = 0; recul < nombre; recul += 1) {
      const jour = new Date(ancre);
      jour.setDate(jour.getDate() - recul);
      cles.add(cleJour(jour));
    }
    return cles;
  }, [periode, ancre]);

  const presencesPeriode = useMemo(
    () => presences.filter((pointage) => joursPeriode.has(pointage.date)),
    [presences, joursPeriode],
  );

  /* -- Indicateurs de la période -------------------------------------- */

  const stats = useMemo(() => {
    let presents = 0;
    let termines = 0;
    let absences = 0;
    let retards = 0;
    let minutesRetard = 0;

    for (const pointage of presencesPeriode) {
      if (pointage.statut === 'PRESENT' || pointage.statut === 'RETARD') presents += 1;
      else if (pointage.statut === 'TERMINE') termines += 1;
      else if (pointage.statut === 'ABSENT') absences += 1;

      if (pointage.retardMinutes > 0) {
        retards += 1;
        minutesRetard += pointage.retardMinutes;
      }
    }

    const attendus = presents + termines + absences;
    return {
      presents,
      termines,
      absences,
      retards,
      minutesRetard,
      tauxPresence: pourcentage(presents + termines, attendus),
    };
  }, [presencesPeriode]);

  /* -- Agrégation par employé ----------------------------------------- */

  const agregatsParEmploye = useMemo(() => {
    const parEmploye = new Map<string, Pointage[]>();
    for (const pointage of presencesPeriode) {
      const liste = parEmploye.get(pointage.employeId);
      if (liste) liste.push(pointage);
      else parEmploye.set(pointage.employeId, [pointage]);
    }

    const index = new Map<string, AgregatEmploye>();
    for (const [employeId, liste] of parEmploye) {
      const employe = employesParId.get(employeId);
      if (!employe) continue;

      const journal = [...liste].sort((a, b) => b.date.localeCompare(a.date));
      const travailles = journal.filter((pointage) => pointage.statut !== 'ABSENT');
      // Un poste encore ouvert compte comme jour travaillé mais n'apporte
      // pas encore d'heures : il est exclu du calcul de la moyenne.
      const mesures = travailles.filter((pointage) => pointage.dureeMinutes !== null);
      const minutesTotal = mesures.reduce(
        (somme, pointage) => somme + (pointage.dureeMinutes ?? 0),
        0,
      );

      index.set(employeId, {
        employe,
        journal,
        joursTravailles: travailles.length,
        joursMesures: mesures.length,
        minutesTotal,
        moyenneMinutes: mesures.length === 0 ? 0 : Math.round(minutesTotal / mesures.length),
        retards: journal.filter((pointage) => pointage.retardMinutes > 0).length,
        absences: journal.length - travailles.length,
        // Les week-ends ne produisent pas d'enregistrement : le dénominateur
        // n'est donc composé que des journées effectivement attendues.
        tauxAssiduite: pourcentage(travailles.length, journal.length),
      });
    }
    return index;
  }, [presencesPeriode, employesParId]);

  /* -- Filtres --------------------------------------------------------- */

  const filtresActifs =
    recherche.trim() !== '' || service !== 'tous' || statut !== 'tous';

  function reinitialiser() {
    setRecherche('');
    setService('tous');
    setStatut('tous');
  }

  const pointagesDuJour = useMemo(() => {
    if (periode !== 'jour') return [];
    const requete = recherche.trim().toLowerCase();

    return presencesPeriode.filter((pointage) => {
      const employe = employesParId.get(pointage.employeId);
      if (!employe) return false;
      if (service !== 'tous' && employe.service !== service) return false;
      if (statut !== 'tous' && pointage.statut !== statut) return false;
      if (!requete) return true;
      return `${employe.prenom} ${employe.nom}`.toLowerCase().includes(requete);
    });
  }, [periode, presencesPeriode, employesParId, service, statut, recherche]);

  const lignesAgregees = useMemo(() => {
    if (periode === 'jour') return [];
    const requete = recherche.trim().toLowerCase();

    return [...agregatsParEmploye.values()].filter((agregat) => {
      if (service !== 'tous' && agregat.employe.service !== service) return false;
      // En vue agrégée, le filtre de statut retient les employés ayant connu
      // au moins une journée dans cet état sur la période.
      if (statut !== 'tous' && !agregat.journal.some((p) => p.statut === statut)) {
        return false;
      }
      if (!requete) return true;
      return `${agregat.employe.prenom} ${agregat.employe.nom}`
        .toLowerCase()
        .includes(requete);
    });
  }, [periode, agregatsParEmploye, service, statut, recherche]);

  const nombreLignes =
    periode === 'jour' ? pointagesDuJour.length : lignesAgregees.length;

  /* -- Colonnes -------------------------------------------------------- */

  const colonnesJour = useMemo<Array<Colonne<Pointage>>>(
    () => [
      {
        cle: 'employe',
        entete: 'Employé',
        valeurTri: (pointage) => {
          const employe = employesParId.get(pointage.employeId);
          return employe ? `${employe.nom} ${employe.prenom}` : '';
        },
        rendu: (pointage) => {
          const employe = employesParId.get(pointage.employeId);
          return employe ? (
            <CelluleEmploye employe={employe} />
          ) : (
            <span className="text-sm text-text-dim">Employé inconnu</span>
          );
        },
      },
      {
        cle: 'service',
        entete: 'Service',
        secondaire: true,
        valeurTri: (pointage) => employesParId.get(pointage.employeId)?.service ?? '',
        rendu: (pointage) => (
          <span className="text-sm text-text-muted">
            {employesParId.get(pointage.employeId)?.service ?? '—'}
          </span>
        ),
      },
      {
        cle: 'entree',
        entete: 'Entrée',
        aligne: 'droite',
        largeur: '6.5rem',
        // Les absents n'ont pas d'heure d'entrée : ils sont renvoyés en fin
        // de tri croissant plutôt qu'en tête.
        valeurTri: (pointage) => pointage.heureEntree ?? '9999',
        rendu: (pointage) => (
          <span className="text-sm tabular text-text">
            {pointage.heureEntree ? formaterHeure(pointage.heureEntree) : '—'}
          </span>
        ),
      },
      {
        cle: 'sortie',
        entete: 'Sortie',
        aligne: 'droite',
        largeur: '6.5rem',
        valeurTri: (pointage) => pointage.heureSortie ?? '9999',
        rendu: (pointage) => (
          <span className="text-sm tabular text-text-muted">
            {pointage.heureSortie ? formaterHeure(pointage.heureSortie) : '—'}
          </span>
        ),
      },
      {
        cle: 'duree',
        entete: 'Durée',
        aligne: 'droite',
        largeur: '6.5rem',
        valeurTri: (pointage) => pointage.dureeMinutes ?? -1,
        rendu: (pointage) => (
          <span className="text-sm tabular text-text">
            {formaterDuree(pointage.dureeMinutes)}
          </span>
        ),
      },
      {
        cle: 'retard',
        entete: 'Retard',
        aligne: 'droite',
        largeur: '7rem',
        valeurTri: (pointage) => pointage.retardMinutes,
        rendu: (pointage) =>
          pointage.retardMinutes > 0 ? (
            <Etiquette ton="attention">{pointage.retardMinutes} min</Etiquette>
          ) : (
            <span className="text-sm text-text-dim">—</span>
          ),
      },
      {
        cle: 'statut',
        entete: 'Statut',
        largeur: '9rem',
        valeurTri: (pointage) => STATUTS[pointage.statut].libelle,
        rendu: (pointage) => (
          <Etiquette ton={STATUTS[pointage.statut].ton} pastille>
            {STATUTS[pointage.statut].libelle}
          </Etiquette>
        ),
      },
    ],
    [employesParId],
  );

  const colonnesAgregat = useMemo<Array<Colonne<AgregatEmploye>>>(
    () => [
      {
        cle: 'employe',
        entete: 'Employé',
        valeurTri: (agregat) => `${agregat.employe.nom} ${agregat.employe.prenom}`,
        rendu: (agregat) => <CelluleEmploye employe={agregat.employe} />,
      },
      {
        cle: 'service',
        entete: 'Service',
        secondaire: true,
        valeurTri: (agregat) => agregat.employe.service,
        rendu: (agregat) => (
          <span className="text-sm text-text-muted">{agregat.employe.service}</span>
        ),
      },
      {
        cle: 'jours',
        entete: 'Jours travaillés',
        aligne: 'droite',
        largeur: '8rem',
        valeurTri: (agregat) => agregat.joursTravailles,
        rendu: (agregat) => (
          <span className="text-sm tabular text-text">{agregat.joursTravailles}</span>
        ),
      },
      {
        cle: 'heures',
        entete: 'Total d’heures',
        aligne: 'droite',
        largeur: '8rem',
        valeurTri: (agregat) => agregat.minutesTotal,
        rendu: (agregat) => (
          <span className="text-sm tabular text-text">
            {formaterDuree(agregat.minutesTotal)}
          </span>
        ),
      },
      {
        cle: 'moyenne',
        entete: 'Moyenne / jour',
        aligne: 'droite',
        largeur: '8rem',
        secondaire: true,
        valeurTri: (agregat) => agregat.moyenneMinutes,
        rendu: (agregat) => (
          <span className="text-sm tabular text-text-muted">
            {agregat.joursMesures === 0 ? '—' : formaterDuree(agregat.moyenneMinutes)}
          </span>
        ),
      },
      {
        cle: 'retards',
        entete: 'Retards',
        aligne: 'droite',
        largeur: '6.5rem',
        valeurTri: (agregat) => agregat.retards,
        rendu: (agregat) =>
          agregat.retards > 0 ? (
            <Etiquette ton="attention">{agregat.retards}</Etiquette>
          ) : (
            <span className="text-sm tabular text-text-dim">0</span>
          ),
      },
      {
        cle: 'absences',
        entete: 'Absences',
        aligne: 'droite',
        largeur: '6.5rem',
        valeurTri: (agregat) => agregat.absences,
        rendu: (agregat) =>
          agregat.absences > 0 ? (
            <Etiquette ton="danger">{agregat.absences}</Etiquette>
          ) : (
            <span className="text-sm tabular text-text-dim">0</span>
          ),
      },
      {
        cle: 'assiduite',
        entete: 'Assiduité',
        aligne: 'droite',
        largeur: '10rem',
        valeurTri: (agregat) => agregat.tauxAssiduite,
        rendu: (agregat) => <BarreTaux valeur={agregat.tauxAssiduite} />,
      },
    ],
    [],
  );

  /* -- Détail employé --------------------------------------------------- */

  const detail = employeSelectionne
    ? agregatsParEmploye.get(employeSelectionne)
    : undefined;

  const libellePeriode =
    PERIODES.find((p) => p.cle === periode)?.libelle ?? "Aujourd'hui";

  return (
    <div className="flex flex-col gap-5">
      <Onglets
        onglets={PERIODES.map(({ cle, libelle }) => ({ cle, libelle }))}
        actif={periode}
        onChange={(cle) => setPeriode(cle)}
        label="Période de suivi des pointages"
      />

      {/* Indicateurs de la période retenue */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Présents"
          valeur={formaterNombre(stats.presents)}
          unite="postes en cours"
          ton="succes"
          detail={`Taux de présence ${stats.tauxPresence.toFixed(1)} %`}
          icone={<UserCheck className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Postes terminés"
          valeur={formaterNombre(stats.termines)}
          unite="pointages clos"
          detail={`Sur ${libellePeriode.toLowerCase()}`}
          icone={<CalendarCheck2 className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Absences"
          valeur={formaterNombre(stats.absences)}
          unite="journées"
          ton={stats.absences > 0 ? 'danger' : 'neutre'}
          detail="Journées ouvrées sans badgeage d’entrée"
          icone={<UserX className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Retards"
          valeur={formaterNombre(stats.retards)}
          unite="arrivées tardives"
          ton={stats.retards > 0 ? 'attention' : 'neutre'}
          detail={`${formaterDuree(stats.minutesRetard)} cumulées`}
          icone={<AlarmClock className="size-4" aria-hidden="true" />}
        />
      </div>

      <Panneau
        titre={periode === 'jour' ? 'Pointages du jour' : 'Synthèse par employé'}
        soustitre={
          periode === 'jour'
            ? formaterDateLongue(new Date(ancre).toISOString())
            : `Cumul sur ${libellePeriode.toLowerCase()} — une ligne par employé ayant au moins une journée recensée`
        }
        sansPadding
      >
        {/* Barre de filtres — une seule ligne au-dessus du tableau */}
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
          <Recherche
            valeur={recherche}
            onChange={setRecherche}
            label="Rechercher un employé par son nom"
            placeholder="Nom de l’employé…"
            className="min-w-52 flex-1 basis-64"
          />

          <div className="w-full sm:w-52">
            <Liste
              aria-label="Filtrer par service"
              value={service}
              onChange={(evenement) =>
                setService(evenement.target.value as Service | 'tous')
              }
            >
              <option value="tous">Tous les services</option>
              {SERVICES.map((nom) => (
                <option key={nom} value={nom}>
                  {nom}
                </option>
              ))}
            </Liste>
          </div>

          <div className="w-full sm:w-48">
            <Liste
              aria-label="Filtrer par statut de pointage"
              value={statut}
              onChange={(evenement) =>
                setStatut(evenement.target.value as StatutPresence | 'tous')
              }
            >
              <option value="tous">Tous les statuts</option>
              {ORDRE_STATUTS.map((cle) => (
                <option key={cle} value={cle}>
                  {STATUTS[cle].libelle}
                </option>
              ))}
            </Liste>
          </div>

          <div className="flex items-center gap-3 sm:ml-auto">
            <p aria-live="polite" className="text-xs tabular text-text-dim">
              {formaterNombre(nombreLignes)}{' '}
              {periode === 'jour'
                ? `pointage${nombreLignes > 1 ? 's' : ''}`
                : `employé${nombreLignes > 1 ? 's' : ''}`}
            </p>
            {filtresActifs && (
              <Bouton
                taille="sm"
                variante="fantome"
                onClick={reinitialiser}
                iconeGauche={<RotateCcw className="size-4" aria-hidden="true" />}
              >
                Réinitialiser
              </Bouton>
            )}
          </div>
        </div>

        {nombreLignes === 0 ? (
          <EtatVide
            titre={filtresActifs ? 'Aucun pointage ne correspond' : 'Aucun pointage recensé'}
            message={
              filtresActifs
                ? 'Aucun employé ne répond aux critères retenus sur cette période. Élargissez la recherche ou réinitialisez les filtres.'
                : 'Aucun badgeage d’entrée n’a encore été enregistré sur cette période. Les pointages apparaissent dès la première présentation de carte à l’accueil.'
            }
            icone={<SearchX className="size-8" aria-hidden="true" />}
            action={
              filtresActifs ? (
                <Bouton
                  variante="secondaire"
                  onClick={reinitialiser}
                  iconeGauche={<RotateCcw className="size-4" aria-hidden="true" />}
                >
                  Réinitialiser les filtres
                </Bouton>
              ) : undefined
            }
          />
        ) : periode === 'jour' ? (
          // `key` : sans lui, React réutiliserait l'instance de tableau d'une
          // vue à l'autre et conserverait un tri portant sur une colonne
          // qui n'existe plus.
          <Tableau
            key={periode}
            colonnes={colonnesJour}
            lignes={pointagesDuJour}
            cleLigne={(pointage) => pointage.id}
            onLigneClick={(pointage) => setEmployeSelectionne(pointage.employeId)}
            legende="Pointages du jour : employé, service, heure d'entrée, heure de sortie, durée travaillée, retard et statut."
            parPage={20}
            triInitial={{ cle: 'entree', sens: 'asc' }}
          />
        ) : (
          <Tableau
            key={periode}
            colonnes={colonnesAgregat}
            lignes={lignesAgregees}
            cleLigne={(agregat) => agregat.employe.id}
            onLigneClick={(agregat) => setEmployeSelectionne(agregat.employe.id)}
            legende="Synthèse des pointages par employé : jours travaillés, total d'heures, moyenne quotidienne, retards, absences et taux d'assiduité."
            parPage={20}
            triInitial={{ cle: 'heures', sens: 'desc' }}
          />
        )}
      </Panneau>

      {/* Tiroir de détail — historique jour par jour sur la période */}
      {detail && (
        <Tiroir
          ouvert
          onFermer={() => setEmployeSelectionne(null)}
          titre={`${detail.employe.prenom} ${detail.employe.nom}`}
          soustitre={`${detail.employe.matricule} · ${detail.employe.service} · ${detail.employe.poste}`}
          pied={
            <Bouton variante="fantome" onClick={() => setEmployeSelectionne(null)}>
              Fermer
            </Bouton>
          }
        >
          <div className="flex flex-col gap-6">
            <section>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-text-muted uppercase">
                Totaux sur {libellePeriode.toLowerCase()}
              </h3>
              <div className="grid grid-cols-2 gap-3">
                <Totaux libelle="Jours travaillés" valeur={detail.joursTravailles} />
                <Totaux libelle="Total d’heures" valeur={formaterDuree(detail.minutesTotal)} />
                <Totaux
                  libelle="Moyenne quotidienne"
                  valeur={
                    detail.joursMesures === 0 ? '—' : formaterDuree(detail.moyenneMinutes)
                  }
                />
                <Totaux
                  libelle="Taux d’assiduité"
                  valeur={`${Math.round(detail.tauxAssiduite)} %`}
                />
              </div>

              <dl className="mt-3">
                <LigneDefinition libelle="Horaire contractuel">
                  {detail.employe.horaireDebut} – {detail.employe.horaireFin}
                </LigneDefinition>
                <LigneDefinition libelle="Retards">
                  {detail.retards > 0 ? (
                    <Etiquette ton="attention">
                      {detail.retards} journée{detail.retards > 1 ? 's' : ''}
                    </Etiquette>
                  ) : (
                    'Aucun'
                  )}
                </LigneDefinition>
                <LigneDefinition libelle="Absences">
                  {detail.absences > 0 ? (
                    <Etiquette ton="danger">
                      {detail.absences} journée{detail.absences > 1 ? 's' : ''}
                    </Etiquette>
                  ) : (
                    'Aucune'
                  )}
                </LigneDefinition>
                <LigneDefinition libelle="Journées recensées">
                  {detail.journal.length}
                </LigneDefinition>
              </dl>
            </section>

            <section>
              <h3 className="mb-2 text-xs font-semibold tracking-wide text-text-muted uppercase">
                Historique jour par jour
              </h3>
              <ul className="flex flex-col gap-2">
                {detail.journal.map((pointage) => (
                  <li
                    key={pointage.id}
                    className="rounded-lg border border-border bg-surface-2 px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium text-text first-letter:uppercase">
                        {formaterDateLongue(isoDepuisJour(pointage.date))}
                      </span>
                      <Etiquette ton={STATUTS[pointage.statut].ton} pastille>
                        {STATUTS[pointage.statut].libelle}
                      </Etiquette>
                    </div>

                    <p className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-dim">
                      <span>
                        Entrée{' '}
                        <span className="tabular text-text-muted">
                          {pointage.heureEntree ? formaterHeure(pointage.heureEntree) : '—'}
                        </span>
                      </span>
                      <span>
                        Sortie{' '}
                        <span className="tabular text-text-muted">
                          {pointage.heureSortie ? formaterHeure(pointage.heureSortie) : '—'}
                        </span>
                      </span>
                      <span>
                        Durée{' '}
                        <span className="tabular text-text-muted">
                          {formaterDuree(pointage.dureeMinutes)}
                        </span>
                      </span>
                      {pointage.retardMinutes > 0 && (
                        <span className="text-warning">
                          Retard de {pointage.retardMinutes} min
                        </span>
                      )}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </Tiroir>
      )}
    </div>
  );
}
