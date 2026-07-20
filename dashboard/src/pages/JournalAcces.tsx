/**
 * Journal des badgeages.
 *
 * Flux chronologique de toutes les présentations de carte aux lecteurs du
 * site. Chaque ligne porte le verdict du contrôle d'accès et le score du
 * moteur IA ; le tiroir de détail restitue l'explication du verdict quand
 * une alerte a été levée sur l'événement — c'est l'exigence d'explicabilité
 * du document de conception : jamais de refus opaque.
 */

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BrainCircuit,
  DoorOpen,
  LogIn,
  LogOut,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import {
  Avatar,
  Bouton,
  Etiquette,
  Indicateur,
  JaugeScore,
  LigneDefinition,
  Liste,
  Mono,
  NiveauZone,
  Panneau,
  Recherche,
  Tableau,
  Tiroir,
  type Colonne,
} from '@/components/ui';
import { useStore } from '@/store/useStore';
import type {
  AccesJournal,
  AlerteIA,
  Gravite,
  ResultatAcces,
  StatutEmploye,
} from '@/types';
import { MOTIFS_REFUS, NIVEAUX_SECURITE, ROLE_LABELS, TYPES_ALERTE } from '@/types';
import {
  formaterDateHeure,
  formaterHeurePrecise,
  formaterNombre,
  formaterRelatif,
  initiales,
} from '@/lib/format';
import { SEUIL_ANOMALIE } from '@/lib/ai';

/* ------------------------------------------------------------------ */
/* Constantes locales                                                   */
/* ------------------------------------------------------------------ */

type ClePeriode = '24h' | '7j' | '30j' | 'tout';

const HEURE_MS = 3_600_000;

/** `heures: null` = aucune borne, tout l'historique conservé. */
const PERIODES: Record<ClePeriode, { libelle: string; heures: number | null }> = {
  '24h': { libelle: 'Dernières 24 heures', heures: 24 },
  '7j': { libelle: '7 derniers jours', heures: 24 * 7 },
  '30j': { libelle: '30 derniers jours', heures: 24 * 30 },
  tout: { libelle: 'Tout l’historique', heures: null },
};

const ORDRE_PERIODES: ClePeriode[] = ['24h', '7j', '30j', 'tout'];

const LIBELLES_GRAVITE: Record<Gravite, string> = {
  FAIBLE: 'faible',
  MOYENNE: 'moyenne',
  ELEVEE: 'élevée',
  CRITIQUE: 'critique',
};

const LIBELLES_STATUT_EMPLOYE: Record<StatutEmploye, string> = {
  ACTIF: 'Actif',
  SUSPENDU: 'Suspendu',
  SORTI: 'Sorti des effectifs',
};

/* ------------------------------------------------------------------ */
/* Utilitaires locaux                                                   */
/* ------------------------------------------------------------------ */

/**
 * Horloge rafraîchie périodiquement : sans elle, les écarts relatifs
 * (« il y a 5 min ») et le compteur « en direct » se figeraient au premier
 * rendu de l'écran, ce qui donnerait une console visuellement fausse.
 */
function useMaintenant(intervalle = 30_000): number {
  const [maintenant, setMaintenant] = useState(() => Date.now());

  useEffect(() => {
    const minuteur = setInterval(() => setMaintenant(Date.now()), intervalle);
    return () => clearInterval(minuteur);
  }, [intervalle]);

  return maintenant;
}

const pourcentage = (partie: number, total: number) =>
  total === 0 ? 0 : (partie / total) * 100;

function Section({ titre, children }: { titre: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-semibold tracking-wide text-text-muted uppercase">
        {titre}
      </h3>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

export default function JournalAcces() {
  const accesJournal = useStore((etat) => etat.accesJournal);
  const employes = useStore((etat) => etat.employes);
  const zones = useStore((etat) => etat.zones);
  const alertes = useStore((etat) => etat.alertes);

  const navigate = useNavigate();
  const maintenant = useMaintenant();

  const [recherche, setRecherche] = useState('');
  const [zoneId, setZoneId] = useState<string>('toutes');
  const [resultat, setResultat] = useState<ResultatAcces | 'tous'>('tous');
  const [periode, setPeriode] = useState<ClePeriode>('24h');
  const [selection, setSelection] = useState<AccesJournal | null>(null);

  /* -- Index de résolution ------------------------------------------- */

  const employesParId = useMemo(
    () => new Map(employes.map((employe) => [employe.id, employe])),
    [employes],
  );

  const zonesParId = useMemo(() => new Map(zones.map((zone) => [zone.id, zone])), [zones]);

  /** Alerte rattachée à un événement : la clé est l'id de l'accès. */
  const alerteParEvenement = useMemo(() => {
    const index = new Map<string, AlerteIA>();
    for (const alerte of alertes) {
      if (alerte.evenementId) index.set(alerte.evenementId, alerte);
    }
    return index;
  }, [alertes]);

  /* -- Filtrage ------------------------------------------------------- */

  const accesPeriode = useMemo(() => {
    const { heures } = PERIODES[periode];
    if (heures === null) return accesJournal;
    const limite = maintenant - heures * HEURE_MS;
    return accesJournal.filter((acces) => new Date(acces.horodatage).getTime() >= limite);
  }, [accesJournal, periode, maintenant]);

  const lignes = useMemo(() => {
    const requete = recherche.trim().toLowerCase();

    return accesPeriode.filter((acces) => {
      if (zoneId !== 'toutes' && acces.zoneId !== zoneId) return false;
      if (resultat !== 'tous' && acces.resultat !== resultat) return false;
      if (!requete) return true;

      // La recherche couvre le porteur *et* l'UID : une carte non rattachée
      // à un employé reste retrouvable par son seul identifiant physique.
      if (acces.carteUid.toLowerCase().includes(requete)) return true;

      const employe = acces.employeId ? employesParId.get(acces.employeId) : undefined;
      if (!employe) return false;

      return (
        `${employe.prenom} ${employe.nom}`.toLowerCase().includes(requete) ||
        employe.matricule.toLowerCase().includes(requete)
      );
    });
  }, [accesPeriode, zoneId, resultat, recherche, employesParId]);

  /* -- Indicateurs de la période -------------------------------------- */

  const stats = useMemo(() => {
    let autorises = 0;
    let sommeScores = 0;
    let anormaux = 0;

    for (const acces of accesPeriode) {
      if (acces.resultat === 'AUTORISE') autorises += 1;
      sommeScores += acces.scoreIA;
      if (acces.scoreIA >= SEUIL_ANOMALIE) anormaux += 1;
    }

    const total = accesPeriode.length;
    return {
      total,
      autorises,
      refuses: total - autorises,
      anormaux,
      scoreMoyen: total === 0 ? 0 : Math.round(sommeScores / total),
    };
  }, [accesPeriode]);

  const passagesDerniereHeure = useMemo(
    () =>
      accesJournal.filter(
        (acces) => maintenant - new Date(acces.horodatage).getTime() < HEURE_MS,
      ).length,
    [accesJournal, maintenant],
  );

  const filtresActifs =
    recherche.trim() !== '' || zoneId !== 'toutes' || resultat !== 'tous' || periode !== '24h';

  function reinitialiser() {
    setRecherche('');
    setZoneId('toutes');
    setResultat('tous');
    setPeriode('24h');
  }

  /* -- Colonnes ------------------------------------------------------- */

  // Mémoïsées : le tableau retrie ses lignes dès que la définition change.
  const colonnes = useMemo<Array<Colonne<AccesJournal>>>(
    () => [
      {
        cle: 'horodatage',
        entete: 'Horodatage',
        largeur: '10rem',
        valeurTri: (acces) => acces.horodatage,
        rendu: (acces) => (
          <div title={formaterDateHeure(acces.horodatage)}>
            <span className="block font-mono text-[0.8125rem] tabular text-text">
              {formaterHeurePrecise(acces.horodatage)}
            </span>
            <span className="block text-xs text-text-dim">
              {formaterRelatif(acces.horodatage, maintenant)}
            </span>
          </div>
        ),
      },
      {
        cle: 'employe',
        entete: 'Employé',
        rendu: (acces) => {
          const employe = acces.employeId ? employesParId.get(acces.employeId) : undefined;

          if (!employe) {
            return (
              <div className="flex items-center gap-2.5">
                <Avatar initiales="??" taille="sm" />
                <div className="min-w-0">
                  <span className="block text-sm text-text-dim">Porteur inconnu</span>
                  <Mono className="block text-text-dim">{acces.carteUid}</Mono>
                </div>
              </div>
            );
          }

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
        },
      },
      {
        cle: 'zone',
        entete: 'Zone',
        rendu: (acces) => {
          const zone = zonesParId.get(acces.zoneId);
          if (!zone) return <span className="text-sm text-text-dim">Zone inconnue</span>;

          return (
            <div className="flex flex-col items-start gap-1">
              <span className="text-sm text-text">{zone.nom}</span>
              <NiveauZone
                niveau={zone.niveauSecurite}
                libelle={NIVEAUX_SECURITE[zone.niveauSecurite].libelle}
              />
            </div>
          );
        },
      },
      {
        cle: 'sens',
        entete: 'Sens',
        largeur: '7rem',
        rendu: (acces) => (
          <span className="inline-flex items-center gap-1.5 text-sm text-text-muted">
            {acces.sens === 'ENTREE' ? (
              <LogIn className="size-4 shrink-0 text-accent" aria-hidden="true" />
            ) : (
              <LogOut className="size-4 shrink-0 text-text-dim" aria-hidden="true" />
            )}
            {acces.sens === 'ENTREE' ? 'Entrée' : 'Sortie'}
          </span>
        ),
      },
      {
        cle: 'resultat',
        entete: 'Résultat',
        rendu: (acces) => (
          <div>
            <Etiquette ton={acces.resultat === 'AUTORISE' ? 'succes' : 'danger'} pastille>
              {acces.resultat === 'AUTORISE' ? 'Autorisé' : 'Refusé'}
            </Etiquette>
            {acces.motifRefus && (
              <span className="mt-1 block max-w-52 text-xs leading-snug text-text-dim">
                {MOTIFS_REFUS[acces.motifRefus]}
              </span>
            )}
          </div>
        ),
      },
      {
        cle: 'score',
        entete: 'Score IA',
        largeur: '8rem',
        valeurTri: (acces) => acces.scoreIA,
        rendu: (acces) => <JaugeScore score={acces.scoreIA} />,
      },
      {
        cle: 'lecteur',
        entete: 'Lecteur',
        largeur: '8rem',
        secondaire: true,
        rendu: (acces) => <Mono className="text-text-muted">{acces.lecteurId}</Mono>,
      },
    ],
    [employesParId, zonesParId, maintenant],
  );

  /* -- Détail du passage sélectionné ---------------------------------- */

  const employeSelectionne =
    selection?.employeId ? employesParId.get(selection.employeId) : undefined;
  const zoneSelectionnee = selection ? zonesParId.get(selection.zoneId) : undefined;
  const alerteSelectionnee = selection ? alerteParEvenement.get(selection.id) : undefined;

  return (
    <div className="flex flex-col gap-5">
      {/* Bandeau d'indicateurs — calculé sur la période retenue */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Passages"
          valeur={formaterNombre(stats.total)}
          unite="badgeages"
          detail={PERIODES[periode].libelle}
          icone={<DoorOpen className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Accès autorisés"
          valeur={formaterNombre(stats.autorises)}
          ton="succes"
          detail={`${pourcentage(stats.autorises, stats.total).toFixed(1)} % des passages`}
          icone={<ShieldCheck className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Accès refusés"
          valeur={formaterNombre(stats.refuses)}
          ton={stats.refuses > 0 ? 'danger' : 'neutre'}
          detail={`Taux de refus ${pourcentage(stats.refuses, stats.total).toFixed(1)} %`}
          icone={<ShieldX className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Score IA moyen"
          valeur={stats.scoreMoyen}
          unite="/ 100"
          ton="ia"
          detail={`${formaterNombre(stats.anormaux)} passage${stats.anormaux > 1 ? 's' : ''} au-delà du seuil d’anomalie (${SEUIL_ANOMALIE})`}
          icone={<BrainCircuit className="size-4" aria-hidden="true" />}
        />
      </div>

      <Panneau
        titre="Flux des badgeages"
        soustitre="Chaque présentation de carte est journalisée, qu'elle aboutisse ou non."
        sansPadding
        actions={
          <span className="inline-flex items-center gap-2 text-xs text-text-muted">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-success animate-pulse-dot"
            />
            En direct ·
            <span className="font-medium tabular text-text">{passagesDerniereHeure}</span>
            sur la dernière heure
          </span>
        }
      >
        {/* Barre de filtres — une seule ligne au-dessus du tableau */}
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
          <Recherche
            valeur={recherche}
            onChange={setRecherche}
            label="Rechercher un badgeage par nom, matricule ou UID de carte"
            placeholder="Nom, matricule ou UID de carte…"
            className="min-w-52 flex-1 basis-64"
          />

          <div className="w-full sm:w-52">
            <Liste
              aria-label="Filtrer par zone"
              value={zoneId}
              onChange={(evenement) => setZoneId(evenement.target.value)}
            >
              <option value="toutes">Toutes les zones</option>
              {zones.map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {zone.nom}
                </option>
              ))}
            </Liste>
          </div>

          <div className="w-full sm:w-44">
            <Liste
              aria-label="Filtrer par résultat du contrôle d’accès"
              value={resultat}
              onChange={(evenement) =>
                setResultat(evenement.target.value as ResultatAcces | 'tous')
              }
            >
              <option value="tous">Tous les résultats</option>
              <option value="AUTORISE">Autorisés</option>
              <option value="REFUSE">Refusés</option>
            </Liste>
          </div>

          <div className="w-full sm:w-48">
            <Liste
              aria-label="Filtrer par période"
              value={periode}
              onChange={(evenement) => setPeriode(evenement.target.value as ClePeriode)}
            >
              {ORDRE_PERIODES.map((cle) => (
                <option key={cle} value={cle}>
                  {PERIODES[cle].libelle}
                </option>
              ))}
            </Liste>
          </div>

          <div className="flex items-center gap-3 sm:ml-auto">
            <p aria-live="polite" className="text-xs tabular text-text-dim">
              {formaterNombre(lignes.length)} passage
              {lignes.length > 1 ? 's' : ''}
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

        <Tableau
          colonnes={colonnes}
          lignes={lignes}
          cleLigne={(acces) => acces.id}
          onLigneClick={(acces) => setSelection(acces)}
          legende="Journal des badgeages : horodatage, employé, zone, sens de passage, verdict du contrôle d'accès, score d'anomalie et lecteur."
          videTitre="Aucun passage sur ce périmètre"
          videMessage="Aucun badgeage ne correspond aux filtres retenus. Élargissez la période ou réinitialisez les filtres."
          parPage={20}
          triInitial={{ cle: 'horodatage', sens: 'desc' }}
        />
      </Panneau>

      {/* Tiroir de détail — monté uniquement quand une ligne est ouverte */}
      {selection && (
        <Tiroir
          ouvert
          onFermer={() => setSelection(null)}
          titre="Détail du passage"
          soustitre={`${formaterDateHeure(selection.horodatage)} · ${
            zoneSelectionnee?.nom ?? 'Zone inconnue'
          }`}
          pied={
            <>
              <Bouton variante="fantome" onClick={() => setSelection(null)}>
                Fermer
              </Bouton>
              {alerteSelectionnee && (
                <Bouton
                  variante="primaire"
                  onClick={() => navigate('/alertes')}
                  iconeGauche={<ShieldAlert className="size-4" aria-hidden="true" />}
                >
                  Ouvrir la file d’alertes
                </Bouton>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-6">
            {/* Verdict */}
            <div className="flex flex-wrap items-center gap-3">
              <Etiquette
                ton={selection.resultat === 'AUTORISE' ? 'succes' : 'danger'}
                pastille
              >
                {selection.resultat === 'AUTORISE' ? 'Accès autorisé' : 'Accès refusé'}
              </Etiquette>
              <JaugeScore score={selection.scoreIA} />
              {selection.motifRefus && (
                <span className="text-sm text-text-muted">
                  {MOTIFS_REFUS[selection.motifRefus]}
                </span>
              )}
            </div>

            {/* Explication du verdict rendu par le moteur IA */}
            {alerteSelectionnee && (
              <div className="rounded-card border border-ai/30 bg-ai-soft p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <BrainCircuit
                      className="mt-0.5 size-4 shrink-0 text-ai"
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-text">
                        Explication du verdict IA
                      </h3>
                      <p className="mt-0.5 text-xs text-text-muted">
                        {TYPES_ALERTE[alerteSelectionnee.type].libelle} — gravité{' '}
                        {LIBELLES_GRAVITE[alerteSelectionnee.gravite]}
                      </p>
                    </div>
                  </div>
                  <Etiquette ton="ia">Score {alerteSelectionnee.score} / 100</Etiquette>
                </div>

                <ul className="mt-3 flex flex-col gap-2">
                  {alerteSelectionnee.facteurs.map((facteur) => (
                    <li
                      key={facteur}
                      className="flex items-start gap-2 text-sm leading-relaxed text-text-muted"
                    >
                      <span
                        aria-hidden="true"
                        className="mt-2 size-1 shrink-0 rounded-full bg-ai"
                      />
                      {facteur}
                    </li>
                  ))}
                </ul>

                <p className="mt-3 text-xs leading-relaxed text-text-dim">
                  Chaque facteur ci-dessus a ajouté un poids au score : c'est ce cumul,
                  et non un verdict opaque, qui a porté l'événement au-delà du seuil
                  d'anomalie de {SEUIL_ANOMALIE} points.
                </p>
              </div>
            )}

            {/* Données brutes de l'événement */}
            <Section titre="Événement">
              <dl>
                <LigneDefinition libelle="Identifiant">
                  <Mono>{selection.id}</Mono>
                </LigneDefinition>
                <LigneDefinition libelle="Horodatage">
                  {formaterDateHeure(selection.horodatage)}
                </LigneDefinition>
                <LigneDefinition libelle="Il y a">
                  {formaterRelatif(selection.horodatage, maintenant)}
                </LigneDefinition>
                <LigneDefinition libelle="UID de carte">
                  <Mono>{selection.carteUid}</Mono>
                </LigneDefinition>
                <LigneDefinition libelle="Employé">
                  {employeSelectionne
                    ? `${employeSelectionne.prenom} ${employeSelectionne.nom}`
                    : 'Non rattaché'}
                </LigneDefinition>
                <LigneDefinition libelle="Zone">
                  {zoneSelectionnee?.nom ?? 'Zone inconnue'}
                </LigneDefinition>
                <LigneDefinition libelle="Sens de passage">
                  {selection.sens === 'ENTREE' ? 'Entrée' : 'Sortie'}
                </LigneDefinition>
                <LigneDefinition libelle="Résultat">
                  {selection.resultat === 'AUTORISE' ? 'Autorisé' : 'Refusé'}
                </LigneDefinition>
                <LigneDefinition libelle="Motif de refus">
                  {selection.motifRefus ? MOTIFS_REFUS[selection.motifRefus] : 'Aucun'}
                </LigneDefinition>
                <LigneDefinition libelle="Score d’anomalie">
                  {selection.scoreIA} / 100
                </LigneDefinition>
                <LigneDefinition libelle="Lecteur">
                  <Mono>{selection.lecteurId}</Mono>
                </LigneDefinition>
              </dl>
            </Section>

            {/* Fiche du porteur */}
            <Section titre="Employé">
              {employeSelectionne ? (
                <>
                  <div className="mb-2 flex items-center gap-3">
                    <Avatar
                      initiales={initiales(
                        employeSelectionne.prenom,
                        employeSelectionne.nom,
                      )}
                      taille="lg"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-text">
                        {employeSelectionne.prenom} {employeSelectionne.nom}
                      </p>
                      <p className="truncate text-sm text-text-dim">
                        {employeSelectionne.poste}
                      </p>
                    </div>
                  </div>
                  <dl>
                    <LigneDefinition libelle="Matricule">
                      <Mono>{employeSelectionne.matricule}</Mono>
                    </LigneDefinition>
                    <LigneDefinition libelle="Service">
                      {employeSelectionne.service}
                    </LigneDefinition>
                    <LigneDefinition libelle="Profil">
                      {ROLE_LABELS[employeSelectionne.role]}
                    </LigneDefinition>
                    <LigneDefinition libelle="Statut">
                      <Etiquette
                        ton={employeSelectionne.statut === 'ACTIF' ? 'succes' : 'danger'}
                      >
                        {LIBELLES_STATUT_EMPLOYE[employeSelectionne.statut]}
                      </Etiquette>
                    </LigneDefinition>
                    <LigneDefinition libelle="Horaire habituel">
                      {employeSelectionne.horaireDebut} – {employeSelectionne.horaireFin}
                    </LigneDefinition>
                    <LigneDefinition libelle="Courriel">
                      {employeSelectionne.email}
                    </LigneDefinition>
                    <LigneDefinition libelle="Téléphone">
                      {employeSelectionne.telephone}
                    </LigneDefinition>
                  </dl>
                </>
              ) : (
                <p className="text-sm leading-relaxed text-text-muted">
                  Aucun employé n'est rattaché à l'UID{' '}
                  <Mono>{selection.carteUid}</Mono> : la carte est inconnue du système.
                </p>
              )}
            </Section>

            {/* Fiche de la zone sollicitée */}
            <Section titre="Zone">
              {zoneSelectionnee ? (
                <>
                  <dl>
                    <LigneDefinition libelle="Zone">
                      {zoneSelectionnee.nom}
                    </LigneDefinition>
                    <LigneDefinition libelle="Code">
                      <Mono>{zoneSelectionnee.code}</Mono>
                    </LigneDefinition>
                    <LigneDefinition libelle="Bâtiment">
                      {zoneSelectionnee.batiment}
                    </LigneDefinition>
                    <LigneDefinition libelle="Niveau de sécurité">
                      <NiveauZone
                        niveau={zoneSelectionnee.niveauSecurite}
                        libelle={NIVEAUX_SECURITE[zoneSelectionnee.niveauSecurite].libelle}
                      />
                    </LigneDefinition>
                    <LigneDefinition libelle="Horaires d’ouverture">
                      {zoneSelectionnee.ouvertureDebut} – {zoneSelectionnee.ouvertureFin}
                    </LigneDefinition>
                    <LigneDefinition libelle="Capacité maximale">
                      {zoneSelectionnee.capaciteMax} personnes
                    </LigneDefinition>
                    <LigneDefinition libelle="Lecteur">
                      <Mono>{zoneSelectionnee.lecteurId}</Mono>
                    </LigneDefinition>
                    <LigneDefinition libelle="Services autorisés">
                      {zoneSelectionnee.niveauSecurite === 1 ? (
                        'Tout le personnel'
                      ) : (
                        <span className="flex flex-wrap justify-end gap-1">
                          {zoneSelectionnee.servicesAutorises.map((service) => (
                            <Etiquette key={service}>{service}</Etiquette>
                          ))}
                        </span>
                      )}
                    </LigneDefinition>
                  </dl>
                  <p className="mt-2 text-xs leading-relaxed text-text-dim">
                    {NIVEAUX_SECURITE[zoneSelectionnee.niveauSecurite].description}
                  </p>
                </>
              ) : (
                <p className="text-sm text-text-muted">
                  La zone <Mono>{selection.zoneId}</Mono> n'existe plus dans la
                  configuration du site.
                </p>
              )}
            </Section>
          </div>
        </Tiroir>
      )}
    </div>
  );
}
