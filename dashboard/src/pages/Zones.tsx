/**
 * Zones d'accès et matrice des droits.
 *
 * Deux lectures du même paramétrage : l'onglet « Zones » montre l'état
 * d'occupation de chaque local sur 24 h et permet de le reconfigurer,
 * la matrice croise services et zones pour vérifier d'un coup d'œil la
 * cohérence des habilitations — c'est la vue attendue lors d'un audit.
 */

import { useMemo, useState } from 'react';
import {
  Building2,
  Check,
  Clock,
  DoorOpen,
  Minus,
  ScanLine,
  ShieldAlert,
  Users,
  XCircle,
} from 'lucide-react';
import {
  Bouton,
  Champ,
  Dialogue,
  Etiquette,
  Indicateur,
  Liste,
  Mono,
  NiveauZone,
  Onglets,
  Panneau,
  Saisie,
  cx,
} from '@/components/ui';
import { EtatRequete, SourceDonnees, Tableau, type Colonne } from '@/components/ui';
import { useStore } from '@/store/useStore';
import { useApi } from '@/store/useApi';
import { useRequete } from '@/lib/useRequete';
import {
  droits as droitsApi,
  messageErreur,
  zones as zonesApi,
  type DroitDetailleApi,
} from '@/lib/api';
import { occupationZones } from '@/store/selectors';
import { serviceAutorise } from '@/lib/rules';
import { heureEnMinutes } from '@/lib/format';
import { NIVEAUX_SECURITE, SERVICES } from '@/types';
import type { NiveauSecurite, Service, ZoneAcces } from '@/types';

type Onglet = 'zones' | 'matrice';

const NIVEAUX: NiveauSecurite[] = [1, 2, 3, 4];

interface FormulaireZone {
  nom: string;
  batiment: string;
  niveauSecurite: NiveauSecurite;
  ouvertureDebut: string;
  ouvertureFin: string;
  capaciteMax: string;
  servicesAutorises: Service[];
}

interface ErreursZone {
  nom?: string;
  capaciteMax?: string;
  horaires?: string;
}

/** Reprend les valeurs de la zone pour préremplir le formulaire d'édition. */
function formulaireDepuisZone(zone: ZoneAcces): FormulaireZone {
  return {
    nom: zone.nom,
    batiment: zone.batiment,
    niveauSecurite: zone.niveauSecurite,
    ouvertureDebut: zone.ouvertureDebut,
    ouvertureFin: zone.ouvertureFin,
    capaciteMax: String(zone.capaciteMax),
    servicesAutorises: [...zone.servicesAutorises],
  };
}

/* ------------------------------------------------------------------ */
/* Habilitations sur le serveur                                         */
/* ------------------------------------------------------------------ */

/** Choix d'échéance proposés, convertis en date absolue à l'envoi. */
const ECHEANCES: Array<{ cle: string; libelle: string; heures: number | null }> = [
  { cle: '8h', libelle: 'Fin de journée (8 h)', heures: 8 },
  { cle: '24h', libelle: '24 heures', heures: 24 },
  { cle: '7j', libelle: '7 jours', heures: 168 },
  { cle: 'permanent', libelle: 'Permanent (sans échéance)', heures: null },
];

/**
 * Octroi et reprise d'un accès : `POST /droits`, `GET /droits`,
 * `DELETE /droits/{id}`.
 *
 * Le serveur applique une règle que la maquette ne connaît pas — un
 * superviseur ne peut déléguer, ni reprendre, que les zones auxquelles
 * il a lui-même accès, sous peine de 403. L'administrateur sécurité, lui,
 * n'est pas borné. Inutile de dupliquer ce contrôle ici : le refus vient
 * du serveur, avec son motif.
 *
 * Les zones proposées sont celles de la base, plus celles de la maquette :
 * ce sont deux référentiels distincts, et seul le premier a des
 * identifiants que le serveur reconnaît.
 */
function HabilitationsDistantes() {
  const pousserToast = useStore((etat) => etat.pousserToast);
  const role = useApi((etat) => etat.utilisateur?.role ?? 'EMPLOYE');

  const [matricule, setMatricule] = useState('');
  const [idZone, setIdZone] = useState<number | null>(null);
  const [echeance, setEcheance] = useState('24h');
  const [enCours, setEnCours] = useState(false);
  const [repriseEnCours, setRepriseEnCours] = useState<number | null>(null);
  const [erreur, setErreur] = useState<string | undefined>();

  const requeteZones = useRequete((signal) => zonesApi.lister(signal), []);
  const requeteDroits = useRequete((signal) => droitsApi.lister({}, signal), []);

  const zonesDisponibles = requeteZones.donnees ?? [];
  const habilite = role === 'SUPERVISEUR' || role === 'ADMIN_SECURITE';

  // La première zone servie fait office de défaut, une fois la liste
  // arrivée — l'écran ne peut pas la deviner avant.
  const zoneChoisie = idZone ?? zonesDisponibles[0]?.id_zone ?? null;

  async function accorder() {
    if (zoneChoisie === null) return;
    setEnCours(true);
    setErreur(undefined);
    try {
      const choix = ECHEANCES.find((e) => e.cle === echeance);
      const dateFin =
        choix?.heures == null
          ? null
          : new Date(Date.now() + choix.heures * 3_600_000).toISOString();

      const droit = await droitsApi.accorder({
        matriculeEmploye: matricule.trim().toUpperCase(),
        idZone: zoneChoisie,
        dateFin,
      });

      const zone = zonesDisponibles.find((z) => z.id_zone === zoneChoisie);
      pousserToast(
        'succes',
        `Droit n° ${droit.id_droit} accordé`,
        `${matricule.trim().toUpperCase()} accède à ${zone?.nom_zone ?? `la zone ${zoneChoisie}`}${
          droit.date_fin
            ? ` jusqu’au ${new Date(droit.date_fin).toLocaleString('fr-FR')}`
            : ' sans échéance'
        }.`,
      );
      setMatricule('');
      requeteDroits.recharger();
    } catch (cause) {
      // 403 : le superviseur n'a pas lui-même accès à cette zone.
      // 404 : matricule inconnu. 409 : un droit actif existe déjà.
      setErreur(messageErreur(cause));
    } finally {
      setEnCours(false);
    }
  }

  async function reprendre(idDroit: number, matriculeCible: string, nomZone: string) {
    setRepriseEnCours(idDroit);
    try {
      await droitsApi.reprendre(idDroit);
      pousserToast(
        'succes',
        `Droit n° ${idDroit} repris`,
        `${matriculeCible} n’accède plus à ${nomZone}. La reprise est journalisée.`,
      );
      requeteDroits.recharger();
    } catch (cause) {
      pousserToast('erreur', 'Reprise refusée', messageErreur(cause));
    } finally {
      setRepriseEnCours(null);
    }
  }

  type LigneDroit = DroitDetailleApi;

  const colonnes: Array<Colonne<LigneDroit>> = [
    {
      cle: 'matricule',
      entete: 'Employé',
      valeurTri: (d) => d.matricule,
      rendu: (d) => <Mono className="text-text">{d.matricule}</Mono>,
    },
    {
      cle: 'zone',
      entete: 'Zone',
      valeurTri: (d) => d.nom_zone,
      rendu: (d) => <span className="text-text">{d.nom_zone}</span>,
    },
    {
      cle: 'echeance',
      entete: 'Échéance',
      valeurTri: (d) => d.date_fin ?? '',
      rendu: (d) =>
        d.date_fin ? (
          <span className="tabular whitespace-nowrap text-text-muted">
            {new Date(d.date_fin).toLocaleString('fr-FR')}
          </span>
        ) : (
          <Etiquette>Permanent</Etiquette>
        ),
    },
    {
      cle: 'accordant',
      entete: 'Accordé par',
      secondaire: true,
      valeurTri: (d) => d.matricule_accordant ?? '',
      rendu: (d) => (
        <span className="text-text-dim">{d.matricule_accordant ?? 'Système'}</span>
      ),
    },
    {
      cle: 'actions',
      entete: 'Reprise',
      aligne: 'droite',
      rendu: (d) =>
        habilite ? (
          <Bouton
            taille="sm"
            variante="danger"
            chargement={repriseEnCours === d.id_droit}
            onClick={() => void reprendre(d.id_droit, d.matricule, d.nom_zone)}
          >
            Reprendre
          </Bouton>
        ) : (
          <span className="text-xs text-text-dim">Lecture seule</span>
        ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Panneau
        titre="Accorder un accès sur le serveur"
        soustitre="POST /droits — un superviseur ne peut déléguer que les zones qu’il détient lui-même."
        actions={<SourceDonnees distante />}
      >
        {!habilite ? (
          <p className="text-sm text-text-muted">
            Réservé aux superviseurs et à l’administrateur sécurité : le serveur répondrait 403
            pour le rôle actuellement connecté.
          </p>
        ) : (
          <form
            noValidate
            onSubmit={(evenement) => {
              evenement.preventDefault();
              if (matricule.trim()) void accorder();
            }}
            className="grid gap-4 sm:grid-cols-2 xl:grid-cols-[12rem_1fr_14rem_auto] xl:items-start"
          >
            <Champ label="Matricule" obligatoire erreur={erreur}>
              {(proprietes) => (
                <Saisie
                  {...proprietes}
                  type="text"
                  autoCapitalize="characters"
                  placeholder="EMP004"
                  value={matricule}
                  onChange={(evenement) => setMatricule(evenement.target.value)}
                />
              )}
            </Champ>

            <Champ
              label="Zone"
              obligatoire
              aide="Zones lues sur le serveur (GET /zones), distinctes de celles de la maquette."
            >
              {(proprietes) => (
                <Liste
                  {...proprietes}
                  value={zoneChoisie === null ? '' : String(zoneChoisie)}
                  disabled={requeteZones.chargement || zonesDisponibles.length === 0}
                  onChange={(evenement) => setIdZone(Number(evenement.target.value))}
                >
                  {zonesDisponibles.map((zone) => (
                    <option key={zone.id_zone} value={zone.id_zone}>
                      {zone.nom_zone} — niveau {zone.niveau_securite}
                    </option>
                  ))}
                </Liste>
              )}
            </Champ>

            <Champ label="Échéance">
              {(proprietes) => (
                <Liste
                  {...proprietes}
                  value={echeance}
                  onChange={(evenement) => setEcheance(evenement.target.value)}
                >
                  {ECHEANCES.map((option) => (
                    <option key={option.cle} value={option.cle}>
                      {option.libelle}
                    </option>
                  ))}
                </Liste>
              )}
            </Champ>

            <Bouton
              type="submit"
              variante="primaire"
              chargement={enCours}
              disabled={!matricule.trim() || zoneChoisie === null}
              iconeGauche={<Check className="size-4" aria-hidden="true" />}
              className="xl:mt-7"
            >
              Accorder
            </Bouton>
          </form>
        )}
      </Panneau>

      <Panneau
        titre="Habilitations en vigueur"
        soustitre="GET /droits — la reprise désactive le droit sans effacer la trace de l’octroi."
        sansPadding
        actions={
          <Bouton taille="sm" variante="fantome" onClick={requeteDroits.recharger}>
            Actualiser
          </Bouton>
        }
      >
        <EtatRequete
          chargement={requeteDroits.chargement}
          erreur={requeteDroits.erreur}
          onReessayer={requeteDroits.recharger}
        >
          <Tableau
            colonnes={colonnes}
            lignes={requeteDroits.donnees ?? []}
            cleLigne={(d) => String(d.id_droit)}
            legende="Habilitations actives côté serveur"
            triInitial={{ cle: 'matricule', sens: 'asc' }}
            videTitre="Aucune habilitation active"
            videMessage="Aucun droit d’accès n’est en vigueur sur le serveur."
          />
        </EtatRequete>
      </Panneau>
    </div>
  );
}

export default function Zones() {
  const zones = useStore((etat) => etat.zones);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const modifierZone = useStore((etat) => etat.modifierZone);
  const pousserToast = useStore((etat) => etat.pousserToast);
  const connecteApi = useApi((etat) => etat.jeton !== null);

  const [onglet, setOnglet] = useState<Onglet>('zones');
  const [zoneEnEdition, setZoneEnEdition] = useState<ZoneAcces | null>(null);
  const [formulaire, setFormulaire] = useState<FormulaireZone | null>(null);
  const [erreurs, setErreurs] = useState<ErreursZone>({});

  const occupation = useMemo(
    () => occupationZones(zones, accesJournal),
    [zones, accesJournal],
  );

  const synthese = useMemo(() => {
    const passages = occupation.reduce((somme, o) => somme + o.passages24h, 0);
    const refus = occupation.reduce((somme, o) => somme + o.refus24h, 0);
    return {
      passages,
      refus,
      tauxRefus: passages > 0 ? (refus / passages) * 100 : 0,
      critiques: zones.filter((z) => z.niveauSecurite === 4).length,
      batiments: new Set(zones.map((z) => z.batiment)).size,
    };
  }, [occupation, zones]);

  function ouvrirEdition(zone: ZoneAcces) {
    setZoneEnEdition(zone);
    setFormulaire(formulaireDepuisZone(zone));
    setErreurs({});
  }

  function fermerEdition() {
    setZoneEnEdition(null);
    setFormulaire(null);
    setErreurs({});
  }

  function basculerService(service: Service) {
    setFormulaire((courant) =>
      courant === null
        ? courant
        : {
            ...courant,
            servicesAutorises: courant.servicesAutorises.includes(service)
              ? courant.servicesAutorises.filter((s) => s !== service)
              : [...courant.servicesAutorises, service],
          },
    );
  }

  function enregistrer() {
    if (!zoneEnEdition || !formulaire) return;

    const nom = formulaire.nom.trim();
    const capacite = Number(formulaire.capaciteMax);
    const validation: ErreursZone = {};

    if (!nom) {
      validation.nom = 'Le nom de la zone est obligatoire.';
    }
    if (!formulaire.capaciteMax.trim() || !Number.isFinite(capacite) || capacite <= 0) {
      validation.capaciteMax = 'Indiquez une capacité supérieure à zéro.';
    }
    if (!formulaire.ouvertureDebut || !formulaire.ouvertureFin) {
      validation.horaires = 'Renseignez les heures d’ouverture et de fermeture.';
    } else if (
      heureEnMinutes(formulaire.ouvertureFin) <= heureEnMinutes(formulaire.ouvertureDebut)
    ) {
      validation.horaires = 'La fermeture doit être postérieure à l’ouverture.';
    }

    setErreurs(validation);
    if (Object.keys(validation).length > 0) return;

    modifierZone(zoneEnEdition.id, {
      nom,
      batiment: formulaire.batiment.trim(),
      niveauSecurite: formulaire.niveauSecurite,
      ouvertureDebut: formulaire.ouvertureDebut,
      ouvertureFin: formulaire.ouvertureFin,
      capaciteMax: Math.round(capacite),
      servicesAutorises: formulaire.servicesAutorises,
    });

    pousserToast(
      'succes',
      `Zone ${zoneEnEdition.code} mise à jour`,
      `Niveau ${formulaire.niveauSecurite} — ${
        NIVEAUX_SECURITE[formulaire.niveauSecurite].libelle
      }, ${
        formulaire.niveauSecurite === 1
          ? 'ouverte à tout le personnel'
          : `${formulaire.servicesAutorises.length} service(s) autorisé(s)`
      }.`,
    );

    fermerEdition();
  }

  return (
    <div className="flex flex-col gap-5">
      <Onglets
        label="Vues des zones d’accès"
        actif={onglet}
        onChange={setOnglet}
        onglets={[
          { cle: 'zones', libelle: 'Zones', compteur: zones.length },
          { cle: 'matrice', libelle: 'Matrice des droits' },
        ]}
      />

      {onglet === 'zones' ? (
        <>
          {connecteApi && <HabilitationsDistantes />}

          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <Indicateur
              libelle="Zones déclarées"
              valeur={zones.length}
              unite="zones"
              detail={`Réparties sur ${synthese.batiments} bâtiments`}
              icone={<DoorOpen className="size-4" aria-hidden="true" />}
            />
            <Indicateur
              libelle="Zones critiques"
              valeur={synthese.critiques}
              unite="niveau 4"
              detail="Double validation et traçabilité renforcée"
              ton={synthese.critiques > 0 ? 'danger' : 'neutre'}
              icone={<ShieldAlert className="size-4" aria-hidden="true" />}
            />
            <Indicateur
              libelle="Passages sur 24 h"
              valeur={synthese.passages}
              unite="badgeages"
              detail="Toutes zones confondues"
              icone={<ScanLine className="size-4" aria-hidden="true" />}
            />
            <Indicateur
              libelle="Refus sur 24 h"
              valeur={synthese.refus}
              unite="refus"
              detail={`${synthese.tauxRefus.toFixed(1)} % des passages`}
              ton={synthese.refus > 0 ? 'attention' : 'succes'}
              icone={<XCircle className="size-4" aria-hidden="true" />}
            />
          </div>

          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {occupation.map(({ zone, passages24h, refus24h, personnes }) => {
              const taux =
                zone.capaciteMax > 0 ? (personnes / zone.capaciteMax) * 100 : 0;
              // Le remplissage vire à l'ambre puis au rouge à l'approche de
              // la capacité maximale déclarée pour la zone.
              const couleurBarre =
                taux > 90 ? 'bg-danger' : taux > 75 ? 'bg-warning' : 'bg-accent';

              return (
                <li key={zone.id}>
                  <button
                    type="button"
                    onClick={() => ouvrirEdition(zone)}
                    aria-label={`Modifier la zone ${zone.code} — ${zone.nom}`}
                    className={cx(
                      'flex h-full w-full cursor-pointer flex-col gap-3 rounded-card border border-border',
                      'bg-surface p-4 text-left shadow-raised transition-colors duration-150',
                      'hover:border-border-strong hover:bg-surface-2',
                    )}
                  >
                    <span className="flex items-start justify-between gap-3">
                      <span className="min-w-0">
                        <Mono className="block text-text-dim">{zone.code}</Mono>
                        <span className="mt-0.5 block truncate font-medium text-text">
                          {zone.nom}
                        </span>
                        <span className="mt-1 flex items-center gap-1.5 text-xs text-text-dim">
                          <Building2 className="size-3.5 shrink-0" aria-hidden="true" />
                          {zone.batiment}
                        </span>
                      </span>
                      <NiveauZone
                        niveau={zone.niveauSecurite}
                        libelle={NIVEAUX_SECURITE[zone.niveauSecurite].libelle}
                      />
                    </span>

                    <span className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-text-dim">
                      <span className="inline-flex items-center gap-1.5">
                        <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="tabular">
                          {zone.ouvertureDebut} – {zone.ouvertureFin}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Users className="size-3.5 shrink-0" aria-hidden="true" />
                        <span className="tabular">{zone.capaciteMax}</span> places
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <ScanLine className="size-3.5 shrink-0" aria-hidden="true" />
                        <Mono>{zone.lecteurId}</Mono>
                      </span>
                    </span>

                    <span className="block">
                      <span className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                        <span className="text-text-muted">Occupation sur 24 h</span>
                        <span className="tabular text-text">
                          {personnes} / {zone.capaciteMax}
                          <span className="text-text-dim"> ({Math.round(taux)} %)</span>
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className="block h-1.5 overflow-hidden rounded-full bg-surface-3"
                      >
                        <span
                          className={cx(
                            'block h-full rounded-full transition-all duration-300',
                            couleurBarre,
                          )}
                          style={{ width: `${Math.min(100, Math.max(2, taux))}%` }}
                        />
                      </span>
                    </span>

                    <span className="grid grid-cols-3 gap-2 border-t border-border pt-3 text-xs">
                      <span className="block">
                        <span className="block text-text-dim">Passages 24 h</span>
                        <span className="mt-0.5 block font-medium tabular text-text">
                          {passages24h}
                        </span>
                      </span>
                      <span className="block">
                        <span className="block text-text-dim">Personnes</span>
                        <span className="mt-0.5 block font-medium tabular text-text">
                          {personnes}
                        </span>
                      </span>
                      <span className="block">
                        <span className="block text-text-dim">Refus 24 h</span>
                        <span
                          className={cx(
                            'mt-0.5 block font-medium tabular',
                            refus24h > 0 ? 'text-danger' : 'text-text',
                          )}
                        >
                          {refus24h}
                        </span>
                      </span>
                    </span>

                    <span className="flex flex-wrap items-center gap-1.5">
                      {zone.niveauSecurite === 1 ? (
                        <Etiquette>Tout le personnel</Etiquette>
                      ) : zone.servicesAutorises.length === 0 ? (
                        <Etiquette ton="danger">Aucun service autorisé</Etiquette>
                      ) : (
                        zone.servicesAutorises.map((service) => (
                          <Etiquette key={service}>{service}</Etiquette>
                        ))
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      ) : (
        <Panneau
          titre="Matrice des droits d’accès"
          soustitre="Services en lignes, zones en colonnes — état du paramétrage courant"
          sansPadding
        >
          {/* Le défilement latéral reste confiné au tableau : la page ne
              défile jamais horizontalement. */}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <caption className="sr-only">
                Matrice croisée des droits d’accès : pour chaque service en ligne et
                chaque zone en colonne, indication « autorisé » ou « refusé ».
              </caption>
              <thead>
                <tr className="border-b border-border">
                  <th
                    scope="col"
                    className="sticky left-0 z-10 bg-surface px-3 py-2.5 text-left text-xs font-medium tracking-wide text-text-muted uppercase"
                  >
                    Service
                  </th>
                  {zones.map((zone) => (
                    <th
                      key={zone.id}
                      scope="col"
                      title={`${zone.nom} — ${zone.batiment} — niveau ${zone.niveauSecurite} (${
                        NIVEAUX_SECURITE[zone.niveauSecurite].libelle
                      })`}
                      className="px-3 py-2.5 text-center align-bottom whitespace-nowrap"
                    >
                      <span className="block font-mono text-xs font-medium text-text">
                        {zone.code}
                      </span>
                      <span className="mt-0.5 block text-[0.6875rem] font-normal text-text-dim">
                        N{zone.niveauSecurite}
                      </span>
                      <span className="sr-only">{zone.nom}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {SERVICES.map((service) => (
                  <tr
                    key={service}
                    className="border-b border-border/60 transition-colors duration-150 last:border-0 hover:bg-surface-2"
                  >
                    <th
                      scope="row"
                      className="sticky left-0 bg-surface px-3 py-2.5 text-left font-medium whitespace-nowrap text-text"
                    >
                      {service}
                    </th>
                    {zones.map((zone) => {
                      const autorise = serviceAutorise(zone, service);
                      return (
                        <td key={zone.id} className="px-3 py-2.5 text-center">
                          {autorise ? (
                            <Check
                              className="mx-auto size-4 text-success"
                              aria-hidden="true"
                            />
                          ) : (
                            <Minus
                              className="mx-auto size-4 text-text-dim"
                              aria-hidden="true"
                            />
                          )}
                          {/* Le sens ne repose jamais sur la seule couleur. */}
                          <span className="sr-only">
                            {autorise ? 'autorisé' : 'refusé'}
                          </span>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-2 border-t border-border px-4 py-3 text-xs text-text-dim sm:px-5">
            <p className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
              <span className="inline-flex items-center gap-1.5">
                <Check className="size-3.5 text-success" aria-hidden="true" />
                Service autorisé dans la zone
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Minus className="size-3.5 text-text-dim" aria-hidden="true" />
                Accès refusé au service
              </span>
            </p>
            <p className="max-w-3xl leading-relaxed">
              Une zone de niveau 1 est ouverte à tout le personnel, quels que soient
              les services déclarés. Au-delà, l’accès n’est accordé que si le service
              de l’employé figure dans la zone{' '}
              <strong className="font-medium text-text-muted">et</strong> si le niveau
              d’habilitation inscrit sur sa carte est au moins égal au niveau de la
              zone.
            </p>
          </div>
        </Panneau>
      )}

      {zoneEnEdition && formulaire && (
        <Dialogue
          ouvert
          onFermer={fermerEdition}
          titre={`Modifier la zone ${zoneEnEdition.code}`}
          description={`${zoneEnEdition.nom} — lecteur ${zoneEnEdition.lecteurId}`}
          pied={
            <>
              <Bouton variante="fantome" onClick={fermerEdition}>
                Annuler
              </Bouton>
              <Bouton variante="primaire" onClick={enregistrer}>
                Enregistrer
              </Bouton>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Champ label="Nom de la zone" obligatoire erreur={erreurs.nom}>
                {(proprietes) => (
                  <Saisie
                    {...proprietes}
                    type="text"
                    value={formulaire.nom}
                    onChange={(e) =>
                      setFormulaire((f) => (f ? { ...f, nom: e.target.value } : f))
                    }
                  />
                )}
              </Champ>

              <Champ label="Bâtiment">
                {(proprietes) => (
                  <Saisie
                    {...proprietes}
                    type="text"
                    value={formulaire.batiment}
                    onChange={(e) =>
                      setFormulaire((f) => (f ? { ...f, batiment: e.target.value } : f))
                    }
                  />
                )}
              </Champ>
            </div>

            <Champ
              label="Niveau de sécurité"
              aide={NIVEAUX_SECURITE[formulaire.niveauSecurite].description}
            >
              {(proprietes) => (
                <Liste
                  {...proprietes}
                  value={String(formulaire.niveauSecurite)}
                  onChange={(e) =>
                    setFormulaire((f) =>
                      f
                        ? {
                            ...f,
                            niveauSecurite: Number(e.target.value) as NiveauSecurite,
                          }
                        : f,
                    )
                  }
                >
                  {NIVEAUX.map((niveau) => (
                    <option key={niveau} value={niveau}>
                      N{niveau} — {NIVEAUX_SECURITE[niveau].libelle} :{' '}
                      {NIVEAUX_SECURITE[niveau].description}
                    </option>
                  ))}
                </Liste>
              )}
            </Champ>

            <div className="grid gap-4 sm:grid-cols-3">
              <Champ label="Ouverture">
                {(proprietes) => (
                  <Saisie
                    {...proprietes}
                    type="time"
                    value={formulaire.ouvertureDebut}
                    onChange={(e) =>
                      setFormulaire((f) =>
                        f ? { ...f, ouvertureDebut: e.target.value } : f,
                      )
                    }
                  />
                )}
              </Champ>

              {/* L'erreur de plage horaire s'affiche sous « Fermeture » :
                  c'est le champ que le message demande de corriger. */}
              <Champ label="Fermeture" erreur={erreurs.horaires}>
                {(proprietes) => (
                  <Saisie
                    {...proprietes}
                    type="time"
                    value={formulaire.ouvertureFin}
                    onChange={(e) =>
                      setFormulaire((f) => (f ? { ...f, ouvertureFin: e.target.value } : f))
                    }
                  />
                )}
              </Champ>

              <Champ
                label="Capacité maximale"
                obligatoire
                erreur={erreurs.capaciteMax}
              >
                {(proprietes) => (
                  <Saisie
                    {...proprietes}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={formulaire.capaciteMax}
                    onChange={(e) =>
                      setFormulaire((f) => (f ? { ...f, capaciteMax: e.target.value } : f))
                    }
                  />
                )}
              </Champ>
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="text-sm font-medium text-text">
                Services autorisés
              </legend>
              <p id="aide-services-zone" className="text-xs text-text-dim">
                Une zone de niveau 1 reste ouverte à tout le personnel, quels que
                soient les services cochés ci-dessous. À partir du niveau 2, seuls
                les services cochés peuvent franchir le lecteur.
              </p>
              <div className="mt-1 grid gap-1.5 sm:grid-cols-2">
                {SERVICES.map((service) => {
                  const coche = formulaire.servicesAutorises.includes(service);
                  return (
                    <label
                      key={service}
                      className={cx(
                        'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-sm',
                        'transition-colors duration-150',
                        coche
                          ? 'border-accent/40 bg-accent-soft/40 text-text'
                          : 'border-border text-text-muted hover:border-border-strong hover:bg-surface-2',
                      )}
                    >
                      <input
                        type="checkbox"
                        checked={coche}
                        onChange={() => basculerService(service)}
                        aria-describedby="aide-services-zone"
                        className="size-4 shrink-0 cursor-pointer accent-accent"
                      />
                      {service}
                    </label>
                  );
                })}
              </div>
            </fieldset>
          </div>
        </Dialogue>
      )}
    </div>
  );
}
