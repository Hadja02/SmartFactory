/**
 * Gestion du personnel.
 *
 * Écran de référence des fiches employés : recherche, filtres, création et
 * modification. Chaque fiche est mise en regard de sa carte, car c'est elle
 * qui matérialise les droits sur le terrain : un employé sans carte active
 * ne franchit aucun tourniquet et ne règle aucun achat — d'où l'indicateur
 * dédié en tête d'écran.
 */

import { useId, useMemo, useState, type FormEvent } from 'react';
import {
  Clock,
  CreditCard,
  DoorOpen,
  Mail,
  Pencil,
  Phone,
  Receipt,
  UserCheck,
  UserPlus,
  Users,
  UserX,
} from 'lucide-react';
import {
  Avatar,
  Bouton,
  Champ,
  Dialogue,
  Etiquette,
  Indicateur,
  LigneDefinition,
  Liste,
  Mono,
  NiveauZone,
  Panneau,
  Recherche,
  Saisie,
  Tableau,
  Tiroir,
  cx,
  type Colonne,
  type TonEtiquette,
} from '@/components/ui';
import { useStore } from '@/store/useStore';
import { syntheseEmploye } from '@/store/selectors';
import {
  formaterDate,
  formaterDateHeure,
  formaterMontant,
  heureEnMinutes,
  initiales,
} from '@/lib/format';
import {
  MOTIFS_REFUS,
  NIVEAUX_SECURITE,
  POINTS_VENTE,
  ROLE_LABELS,
  ROLES,
  SERVICES,
  type Carte,
  type Employe,
  type Role,
  type Service,
  type StatutCarte,
  type StatutEmploye,
} from '@/types';

/* ------------------------------------------------------------------ */
/* Référentiels d'affichage                                             */
/* ------------------------------------------------------------------ */

const STATUTS_EMPLOYE: StatutEmploye[] = ['ACTIF', 'SUSPENDU', 'SORTI'];

const LIBELLES_STATUT_EMPLOYE: Record<StatutEmploye, string> = {
  ACTIF: 'Actif',
  SUSPENDU: 'Suspendu',
  SORTI: 'Sorti des effectifs',
};

const TONS_STATUT_EMPLOYE: Record<StatutEmploye, TonEtiquette> = {
  ACTIF: 'succes',
  SUSPENDU: 'attention',
  SORTI: 'neutre',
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
  PERDUE: 'neutre',
};

/** L'administrateur sécurité est signalé en rouge : c'est le rôle le plus privilégié. */
const TONS_ROLE: Record<Role, TonEtiquette> = {
  ADMIN_SECURITE: 'danger',
  SUPERVISEUR: 'info',
  EMPLOYE: 'neutre',
};

const ROLES_LISTE: Role[] = [ROLES.EMPLOYE, ROLES.SUPERVISEUR, ROLES.ADMIN_SECURITE];

/* ------------------------------------------------------------------ */
/* Formulaire                                                           */
/* ------------------------------------------------------------------ */

interface FormulaireEmploye {
  prenom: string;
  nom: string;
  matricule: string;
  poste: string;
  service: Service;
  email: string;
  telephone: string;
  role: Role;
  horaireDebut: string;
  horaireFin: string;
  statut: StatutEmploye;
}

type ErreursFormulaire = Partial<Record<keyof FormulaireEmploye, string>>;

const FORMULAIRE_VIDE: FormulaireEmploye = {
  prenom: '',
  nom: '',
  matricule: '',
  poste: '',
  service: 'Production',
  email: '',
  telephone: '',
  role: 'EMPLOYE',
  horaireDebut: '08:00',
  horaireFin: '17:00',
  statut: 'ACTIF',
};

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

export default function Employes() {
  const employes = useStore((etat) => etat.employes);
  const cartes = useStore((etat) => etat.cartes);
  const zones = useStore((etat) => etat.zones);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const transactions = useStore((etat) => etat.transactions);
  const presences = useStore((etat) => etat.presences);
  const alertes = useStore((etat) => etat.alertes);
  const ajouterEmploye = useStore((etat) => etat.ajouterEmploye);
  const modifierEmploye = useStore((etat) => etat.modifierEmploye);
  const pousserToast = useStore((etat) => etat.pousserToast);

  const idFormulaire = useId();

  /* Filtres */
  const [recherche, setRecherche] = useState('');
  const [filtreService, setFiltreService] = useState<'TOUS' | Service>('TOUS');
  const [filtreRole, setFiltreRole] = useState<'TOUS' | Role>('TOUS');
  const [filtreStatut, setFiltreStatut] = useState<'TOUS' | StatutEmploye>('TOUS');

  /* Surfaces */
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [dialogueOuvert, setDialogueOuvert] = useState(false);
  const [editionId, setEditionId] = useState<string | null>(null);
  const [formulaire, setFormulaire] = useState<FormulaireEmploye>(FORMULAIRE_VIDE);
  const [erreurs, setErreurs] = useState<ErreursFormulaire>({});

  /* ---------------------------------------------------------------- */
  /* Dérivations                                                       */
  /* ---------------------------------------------------------------- */

  /**
   * Carte de référence de chaque employé. Un porteur peut avoir plusieurs
   * cartes dans l'historique (perdue puis rééditée) : la carte active prime
   * toujours sur une carte révoquée ou perdue.
   */
  const carteParEmploye = useMemo(() => {
    const index = new Map<string, Carte>();
    for (const carte of cartes) {
      const existante = index.get(carte.employeId);
      if (!existante || (existante.statut !== 'ACTIVE' && carte.statut === 'ACTIVE')) {
        index.set(carte.employeId, carte);
      }
    }
    return index;
  }, [cartes]);

  const nomZone = useMemo(
    () => new Map(zones.map((zone) => [zone.id, zone.nom])),
    [zones],
  );

  const indicateurs = useMemo(
    () => ({
      total: employes.length,
      actifs: employes.filter((e) => e.statut === 'ACTIF').length,
      suspendus: employes.filter((e) => e.statut === 'SUSPENDU').length,
      sansCarte: employes.filter((e) => carteParEmploye.get(e.id)?.statut !== 'ACTIVE')
        .length,
    }),
    [employes, carteParEmploye],
  );

  const lignes = useMemo(() => {
    const requete = recherche.trim().toLowerCase();
    return employes.filter((employe) => {
      if (filtreService !== 'TOUS' && employe.service !== filtreService) return false;
      if (filtreRole !== 'TOUS' && employe.role !== filtreRole) return false;
      if (filtreStatut !== 'TOUS' && employe.statut !== filtreStatut) return false;
      if (!requete) return true;
      return (
        employe.nom.toLowerCase().includes(requete) ||
        employe.prenom.toLowerCase().includes(requete) ||
        employe.matricule.toLowerCase().includes(requete) ||
        employe.email.toLowerCase().includes(requete)
      );
    });
  }, [employes, recherche, filtreService, filtreRole, filtreStatut]);

  const selection = useMemo(
    () => employes.find((employe) => employe.id === selectionId) ?? null,
    [employes, selectionId],
  );

  /** Dossier complet du porteur sélectionné, assemblé à l'ouverture du tiroir. */
  const dossier = useMemo(() => {
    if (!selection) return null;
    return {
      synthese: syntheseEmploye(
        selection.id,
        presences,
        transactions,
        accesJournal,
        alertes,
      ),
      carte: carteParEmploye.get(selection.id) ?? null,
      badgeages: accesJournal
        .filter((acces) => acces.employeId === selection.id)
        .slice(0, 8),
      transactions: transactions
        .filter((transaction) => transaction.employeId === selection.id)
        .slice(0, 5),
    };
  }, [selection, presences, transactions, accesJournal, alertes, carteParEmploye]);

  /* ---------------------------------------------------------------- */
  /* Colonnes                                                          */
  /* ---------------------------------------------------------------- */

  const colonnes = useMemo<Array<Colonne<Employe>>>(
    () => [
      {
        cle: 'employe',
        entete: 'Employé',
        valeurTri: (employe) => `${employe.nom} ${employe.prenom}`,
        rendu: (employe) => (
          <div className="flex items-center gap-3">
            <Avatar initiales={initiales(employe.prenom, employe.nom)} />
            <div className="min-w-0">
              <p className="truncate font-medium text-text">
                {employe.prenom} {employe.nom}
              </p>
              <p className="truncate text-xs text-text-dim">{employe.email}</p>
            </div>
          </div>
        ),
      },
      {
        cle: 'matricule',
        entete: 'Matricule',
        largeur: '8rem',
        valeurTri: (employe) => employe.matricule,
        rendu: (employe) => <Mono className="text-text-muted">{employe.matricule}</Mono>,
      },
      {
        cle: 'poste',
        entete: 'Poste et service',
        valeurTri: (employe) => employe.service,
        rendu: (employe) => (
          <div className="min-w-0">
            <p className="truncate text-text">{employe.poste}</p>
            <p className="truncate text-xs text-text-dim">{employe.service}</p>
          </div>
        ),
      },
      {
        cle: 'role',
        entete: 'Rôle',
        largeur: '11rem',
        rendu: (employe) => (
          <Etiquette ton={TONS_ROLE[employe.role]}>{ROLE_LABELS[employe.role]}</Etiquette>
        ),
      },
      {
        cle: 'horaires',
        entete: 'Horaires',
        secondaire: true,
        largeur: '8rem',
        rendu: (employe) => (
          <span className="tabular text-text-muted">
            {employe.horaireDebut}
            <span aria-hidden="true"> – </span>
            <span className="sr-only"> à </span>
            {employe.horaireFin}
          </span>
        ),
      },
      {
        cle: 'carte',
        entete: 'Carte associée',
        largeur: '11rem',
        rendu: (employe) => {
          const carte = carteParEmploye.get(employe.id);
          if (!carte) {
            return <span className="text-sm text-text-dim">Aucune carte</span>;
          }
          return (
            <div className="flex flex-col items-start gap-1">
              <Mono className="text-text-muted">{carte.uid}</Mono>
              <Etiquette ton={TONS_STATUT_CARTE[carte.statut]}>
                {LIBELLES_STATUT_CARTE[carte.statut]}
              </Etiquette>
            </div>
          );
        },
      },
      {
        cle: 'statut',
        entete: 'Statut',
        largeur: '9rem',
        rendu: (employe) => (
          <Etiquette ton={TONS_STATUT_EMPLOYE[employe.statut]} pastille>
            {LIBELLES_STATUT_EMPLOYE[employe.statut]}
          </Etiquette>
        ),
      },
    ],
    [carteParEmploye],
  );

  /* ---------------------------------------------------------------- */
  /* Création / modification                                           */
  /* ---------------------------------------------------------------- */

  function ouvrirCreation() {
    setEditionId(null);
    setFormulaire(FORMULAIRE_VIDE);
    setErreurs({});
    setDialogueOuvert(true);
  }

  function ouvrirEdition(employe: Employe) {
    setEditionId(employe.id);
    setFormulaire({
      prenom: employe.prenom,
      nom: employe.nom,
      matricule: employe.matricule,
      poste: employe.poste,
      service: employe.service,
      email: employe.email,
      telephone: employe.telephone,
      role: employe.role,
      horaireDebut: employe.horaireDebut,
      horaireFin: employe.horaireFin,
      statut: employe.statut,
    });
    setErreurs({});
    // Le tiroir se referme : deux surfaces modales superposées piégeraient
    // le focus l'une dans l'autre.
    setSelectionId(null);
    setDialogueOuvert(true);
  }

  function majChamp<C extends keyof FormulaireEmploye>(
    champ: C,
    valeur: FormulaireEmploye[C],
  ) {
    setFormulaire((courant) => ({ ...courant, [champ]: valeur }));
  }

  function valider(): ErreursFormulaire {
    const trouvees: ErreursFormulaire = {};

    if (!formulaire.prenom.trim()) trouvees.prenom = 'Le prénom est obligatoire.';
    if (!formulaire.nom.trim()) trouvees.nom = 'Le nom est obligatoire.';
    if (!formulaire.poste.trim()) trouvees.poste = 'Le poste est obligatoire.';
    if (!formulaire.telephone.trim()) {
      trouvees.telephone = 'Le numéro de téléphone est obligatoire.';
    }

    const matricule = formulaire.matricule.trim();
    if (!matricule) {
      trouvees.matricule = 'Le matricule est obligatoire.';
    } else if (
      employes.some(
        (autre) =>
          autre.id !== editionId &&
          autre.matricule.toLowerCase() === matricule.toLowerCase(),
      )
    ) {
      // L'unicité du matricule conditionne l'authentification : deux fiches
      // homonymes rendraient la piste d'audit ambiguë.
      trouvees.matricule = `Le matricule « ${matricule} » est déjà attribué à un autre employé.`;
    }

    const email = formulaire.email.trim();
    if (!email) {
      trouvees.email = 'L’adresse électronique est obligatoire.';
    } else if (!email.includes('@')) {
      trouvees.email = 'Adresse invalide : elle doit contenir un « @ ».';
    }

    if (!formulaire.horaireDebut || !formulaire.horaireFin) {
      trouvees.horaireFin = 'Les horaires de début et de fin sont obligatoires.';
    } else if (
      heureEnMinutes(formulaire.horaireFin) <= heureEnMinutes(formulaire.horaireDebut)
    ) {
      trouvees.horaireFin = `L’heure de fin doit être postérieure à ${formulaire.horaireDebut}.`;
    }

    return trouvees;
  }

  function soumettre(evenement?: FormEvent) {
    evenement?.preventDefault();

    const trouvees = valider();
    setErreurs(trouvees);
    if (Object.keys(trouvees).length > 0) return;

    const donnees = {
      prenom: formulaire.prenom.trim(),
      nom: formulaire.nom.trim(),
      matricule: formulaire.matricule.trim(),
      poste: formulaire.poste.trim(),
      service: formulaire.service,
      email: formulaire.email.trim(),
      telephone: formulaire.telephone.trim(),
      role: formulaire.role,
      horaireDebut: formulaire.horaireDebut,
      horaireFin: formulaire.horaireFin,
      statut: formulaire.statut,
    };

    if (editionId) {
      modifierEmploye(editionId, donnees);
      pousserToast(
        'succes',
        'Fiche mise à jour',
        `Les informations de ${donnees.prenom} ${donnees.nom} ont été enregistrées et tracées dans le journal d’audit.`,
      );
    } else {
      const cree = ajouterEmploye({
        ...donnees,
        dateEmbauche: new Date().toISOString(),
      });
      pousserToast(
        'succes',
        'Employé créé',
        `${cree.prenom} ${cree.nom} (${cree.matricule}) rejoint l’effectif. Émettez sa carte depuis l’écran Cartes.`,
      );
    }

    setDialogueOuvert(false);
  }

  /* ---------------------------------------------------------------- */
  /* Rendu                                                             */
  /* ---------------------------------------------------------------- */

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">
          Fiches du personnel, rôles applicatifs et carte associée à chaque porteur.
        </p>
        <Bouton
          variante="primaire"
          onClick={ouvrirCreation}
          iconeGauche={<UserPlus className="size-4" aria-hidden="true" />}
        >
          Nouvel employé
        </Bouton>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Effectif total"
          valeur={indicateurs.total}
          unite="fiches"
          detail="Toutes situations confondues"
          icone={<Users className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Employés actifs"
          valeur={indicateurs.actifs}
          ton="succes"
          detail="Autorisés à badger sur le site"
          icone={<UserCheck className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Comptes suspendus"
          valeur={indicateurs.suspendus}
          ton={indicateurs.suspendus > 0 ? 'attention' : 'neutre'}
          detail="Accès bloqué en attente de décision"
          icone={<UserX className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Sans carte active"
          valeur={indicateurs.sansCarte}
          ton={indicateurs.sansCarte > 0 ? 'attention' : 'succes'}
          detail="Ni accès aux zones ni paiement possible"
          icone={<CreditCard className="size-4" aria-hidden="true" />}
        />
      </div>

      <Panneau
        titre="Fiches du personnel"
        soustitre={`${lignes.length} fiche(s) affichée(s) sur ${employes.length}`}
        sansPadding
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
          <Recherche
            valeur={recherche}
            onChange={setRecherche}
            label="Rechercher un employé par nom, prénom, matricule ou adresse électronique"
            placeholder="Nom, prénom, matricule, e-mail…"
            className="min-w-56 flex-1"
          />

          <div className="w-full sm:w-48">
            <Liste
              aria-label="Filtrer par service"
              value={filtreService}
              onChange={(e) => setFiltreService(e.target.value as 'TOUS' | Service)}
            >
              <option value="TOUS">Tous les services</option>
              {SERVICES.map((service) => (
                <option key={service} value={service}>
                  {service}
                </option>
              ))}
            </Liste>
          </div>

          <div className="w-full sm:w-52">
            <Liste
              aria-label="Filtrer par rôle applicatif"
              value={filtreRole}
              onChange={(e) => setFiltreRole(e.target.value as 'TOUS' | Role)}
            >
              <option value="TOUS">Tous les rôles</option>
              {ROLES_LISTE.map((role) => (
                <option key={role} value={role}>
                  {ROLE_LABELS[role]}
                </option>
              ))}
            </Liste>
          </div>

          <div className="w-full sm:w-48">
            <Liste
              aria-label="Filtrer par statut"
              value={filtreStatut}
              onChange={(e) => setFiltreStatut(e.target.value as 'TOUS' | StatutEmploye)}
            >
              <option value="TOUS">Tous les statuts</option>
              {STATUTS_EMPLOYE.map((statut) => (
                <option key={statut} value={statut}>
                  {LIBELLES_STATUT_EMPLOYE[statut]}
                </option>
              ))}
            </Liste>
          </div>
        </div>

        <Tableau
          colonnes={colonnes}
          lignes={lignes}
          cleLigne={(employe) => employe.id}
          onLigneClick={(employe) => setSelectionId(employe.id)}
          legende="Liste du personnel : identité, matricule, poste, rôle, horaires, carte associée et statut"
          videTitre="Aucun employé"
          videMessage="Aucune fiche ne correspond à la recherche ou aux filtres sélectionnés. Élargissez les critères ou créez une nouvelle fiche."
          triInitial={{ cle: 'employe', sens: 'asc' }}
        />
      </Panneau>

      {/* ------------------------------------------------------------ */}
      {/* Dialogue de création / modification                           */}
      {/* ------------------------------------------------------------ */}

      <Dialogue
        ouvert={dialogueOuvert}
        onFermer={() => setDialogueOuvert(false)}
        titre={editionId ? 'Modifier la fiche employé' : 'Nouvel employé'}
        description={
          editionId
            ? 'Toute modification est scellée dans le journal d’audit avec l’identité de son auteur.'
            : 'La fiche crée l’identité applicative. La carte RFID/NFC est émise dans un second temps.'
        }
        pied={
          <>
            <Bouton variante="fantome" onClick={() => setDialogueOuvert(false)}>
              Annuler
            </Bouton>
            <Bouton type="submit" form={idFormulaire} variante="primaire">
              {editionId ? 'Enregistrer les modifications' : 'Créer la fiche'}
            </Bouton>
          </>
        }
      >
        <form
          id={idFormulaire}
          onSubmit={soumettre}
          noValidate
          className="grid gap-4 sm:grid-cols-2"
        >
          <Champ label="Prénom" obligatoire erreur={erreurs.prenom}>
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="text"
                autoComplete="given-name"
                placeholder="Aminata"
                value={formulaire.prenom}
                onChange={(e) => majChamp('prenom', e.target.value)}
              />
            )}
          </Champ>

          <Champ label="Nom" obligatoire erreur={erreurs.nom}>
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="text"
                autoComplete="family-name"
                placeholder="Diop"
                value={formulaire.nom}
                onChange={(e) => majChamp('nom', e.target.value)}
              />
            )}
          </Champ>

          <Champ
            label="Matricule"
            obligatoire
            erreur={erreurs.matricule}
            aide="Identifiant unique porté au dos de la carte, format SF-1001."
          >
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="text"
                autoCapitalize="characters"
                placeholder="SF-1023"
                value={formulaire.matricule}
                onChange={(e) => majChamp('matricule', e.target.value)}
              />
            )}
          </Champ>

          <Champ label="Poste" obligatoire erreur={erreurs.poste}>
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="text"
                placeholder="Opérateur de ligne"
                value={formulaire.poste}
                onChange={(e) => majChamp('poste', e.target.value)}
              />
            )}
          </Champ>

          <Champ label="Service" obligatoire>
            {(proprietes) => (
              <Liste
                {...proprietes}
                value={formulaire.service}
                onChange={(e) => majChamp('service', e.target.value as Service)}
              >
                {SERVICES.map((service) => (
                  <option key={service} value={service}>
                    {service}
                  </option>
                ))}
              </Liste>
            )}
          </Champ>

          <Champ
            label="Rôle applicatif"
            obligatoire
            aide="Détermine les écrans accessibles dans la console."
          >
            {(proprietes) => (
              <Liste
                {...proprietes}
                value={formulaire.role}
                onChange={(e) => majChamp('role', e.target.value as Role)}
              >
                {ROLES_LISTE.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </Liste>
            )}
          </Champ>

          <Champ label="Adresse électronique" obligatoire erreur={erreurs.email}>
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="email"
                autoComplete="email"
                placeholder="aminata.diop@smartfactory.sn"
                value={formulaire.email}
                onChange={(e) => majChamp('email', e.target.value)}
              />
            )}
          </Champ>

          <Champ label="Téléphone" obligatoire erreur={erreurs.telephone}>
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="tel"
                autoComplete="tel"
                placeholder="+221 77 000 00 00"
                value={formulaire.telephone}
                onChange={(e) => majChamp('telephone', e.target.value)}
              />
            )}
          </Champ>

          <Champ
            label="Horaire de début"
            obligatoire
            aide="Plage de référence du moteur IA pour détecter un badgeage hors horaire."
          >
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="time"
                value={formulaire.horaireDebut}
                onChange={(e) => majChamp('horaireDebut', e.target.value)}
              />
            )}
          </Champ>

          <Champ label="Horaire de fin" obligatoire erreur={erreurs.horaireFin}>
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="time"
                value={formulaire.horaireFin}
                onChange={(e) => majChamp('horaireFin', e.target.value)}
              />
            )}
          </Champ>

          <Champ label="Statut" obligatoire>
            {(proprietes) => (
              <Liste
                {...proprietes}
                value={formulaire.statut}
                onChange={(e) => majChamp('statut', e.target.value as StatutEmploye)}
              >
                {STATUTS_EMPLOYE.map((statut) => (
                  <option key={statut} value={statut}>
                    {LIBELLES_STATUT_EMPLOYE[statut]}
                  </option>
                ))}
              </Liste>
            )}
          </Champ>
        </form>
      </Dialogue>

      {/* ------------------------------------------------------------ */}
      {/* Tiroir de consultation                                        */}
      {/* ------------------------------------------------------------ */}

      <Tiroir
        ouvert={selection !== null}
        onFermer={() => setSelectionId(null)}
        titre={selection ? `${selection.prenom} ${selection.nom}` : ''}
        soustitre={
          selection ? `${selection.poste} — ${selection.service}` : undefined
        }
        pied={
          selection ? (
            <>
              <Bouton variante="fantome" onClick={() => setSelectionId(null)}>
                Fermer
              </Bouton>
              <Bouton
                variante="primaire"
                onClick={() => ouvrirEdition(selection)}
                iconeGauche={<Pencil className="size-4" aria-hidden="true" />}
              >
                Modifier
              </Bouton>
            </>
          ) : undefined
        }
      >
        {selection && dossier && (
          <div className="flex flex-col gap-6">
            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">Identité</h3>
              <dl>
                <LigneDefinition libelle="Matricule">
                  <Mono>{selection.matricule}</Mono>
                </LigneDefinition>
                <LigneDefinition libelle="Poste">{selection.poste}</LigneDefinition>
                <LigneDefinition libelle="Service">{selection.service}</LigneDefinition>
                <LigneDefinition libelle="Rôle applicatif">
                  <Etiquette ton={TONS_ROLE[selection.role]}>
                    {ROLE_LABELS[selection.role]}
                  </Etiquette>
                </LigneDefinition>
                <LigneDefinition libelle="Adresse électronique">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="size-3.5 text-text-dim" aria-hidden="true" />
                    {selection.email}
                  </span>
                </LigneDefinition>
                <LigneDefinition libelle="Téléphone">
                  <span className="inline-flex items-center gap-1.5 tabular">
                    <Phone className="size-3.5 text-text-dim" aria-hidden="true" />
                    {selection.telephone}
                  </span>
                </LigneDefinition>
                <LigneDefinition libelle="Horaires de référence">
                  <span className="inline-flex items-center gap-1.5 tabular">
                    <Clock className="size-3.5 text-text-dim" aria-hidden="true" />
                    {selection.horaireDebut} à {selection.horaireFin}
                  </span>
                </LigneDefinition>
                <LigneDefinition libelle="Date d’embauche">
                  <span className="tabular">{formaterDate(selection.dateEmbauche)}</span>
                </LigneDefinition>
                <LigneDefinition libelle="Statut">
                  <Etiquette ton={TONS_STATUT_EMPLOYE[selection.statut]} pastille>
                    {LIBELLES_STATUT_EMPLOYE[selection.statut]}
                  </Etiquette>
                </LigneDefinition>
              </dl>
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">
                Synthèse des 30 derniers jours
              </h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <Indicateur
                  libelle="Heures travaillées"
                  valeur={dossier.synthese.heuresMois}
                  unite="h"
                  icone={<Clock className="size-4" aria-hidden="true" />}
                />
                <Indicateur
                  libelle="Journées pointées"
                  valeur={dossier.synthese.presencesMois}
                  unite="jours"
                  icone={<UserCheck className="size-4" aria-hidden="true" />}
                />
                <Indicateur
                  libelle="Retards"
                  valeur={dossier.synthese.retardsMois}
                  ton={dossier.synthese.retardsMois > 0 ? 'attention' : 'neutre'}
                  icone={<Clock className="size-4" aria-hidden="true" />}
                />
                <Indicateur
                  libelle="Dépenses internes"
                  valeur={formaterMontant(dossier.synthese.depensesMois)}
                  icone={<Receipt className="size-4" aria-hidden="true" />}
                />
                <Indicateur
                  libelle="Accès refusés"
                  valeur={dossier.synthese.accesRefuses}
                  ton={dossier.synthese.accesRefuses > 0 ? 'attention' : 'succes'}
                  icone={<DoorOpen className="size-4" aria-hidden="true" />}
                />
                <Indicateur
                  libelle="Alertes ouvertes"
                  valeur={dossier.synthese.alertesOuvertes}
                  ton={dossier.synthese.alertesOuvertes > 0 ? 'danger' : 'succes'}
                  icone={<UserX className="size-4" aria-hidden="true" />}
                />
              </div>
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">Carte associée</h3>
              {dossier.carte ? (
                <dl>
                  <LigneDefinition libelle="UID de la carte">
                    <Mono titre={dossier.carte.uid}>{dossier.carte.uid}</Mono>
                  </LigneDefinition>
                  <LigneDefinition libelle="Solde du porte-monnaie">
                    <span className="tabular">{formaterMontant(dossier.carte.solde)}</span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Plafond journalier">
                    <span className="tabular">
                      {formaterMontant(dossier.carte.plafondJournalier)}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Habilitation">
                    <NiveauZone
                      niveau={dossier.carte.niveauHabilitation}
                      libelle={NIVEAUX_SECURITE[dossier.carte.niveauHabilitation].libelle}
                    />
                  </LigneDefinition>
                  <LigneDefinition libelle="Statut de la carte">
                    <Etiquette ton={TONS_STATUT_CARTE[dossier.carte.statut]} pastille>
                      {LIBELLES_STATUT_CARTE[dossier.carte.statut]}
                    </Etiquette>
                  </LigneDefinition>
                </dl>
              ) : (
                <p className="rounded-lg border border-border bg-surface-2 px-3 py-2.5 text-sm text-text-dim">
                  Aucune carte n’est rattachée à cette fiche : l’employé ne peut ni
                  franchir les tourniquets ni régler d’achat. Émettez une carte depuis
                  l’écran Cartes.
                </p>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">
                Huit derniers badgeages
              </h3>
              {dossier.badgeages.length > 0 ? (
                <ul className="flex flex-col">
                  {dossier.badgeages.map((acces) => (
                    <li
                      key={acces.id}
                      className="flex items-start justify-between gap-3 border-b border-border py-2 last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm text-text">
                          {nomZone.get(acces.zoneId) ?? acces.zoneId}
                          <span className="text-text-dim">
                            {' '}
                            · {acces.sens === 'ENTREE' ? 'entrée' : 'sortie'}
                          </span>
                        </p>
                        <p className="truncate text-xs text-text-dim tabular">
                          {formaterDateHeure(acces.horodatage)}
                          {acces.motifRefus && ` — ${MOTIFS_REFUS[acces.motifRefus]}`}
                        </p>
                      </div>
                      <Etiquette
                        ton={acces.resultat === 'AUTORISE' ? 'succes' : 'danger'}
                      >
                        {acces.resultat === 'AUTORISE' ? 'Autorisé' : 'Refusé'}
                      </Etiquette>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-text-dim">
                  Aucun badgeage enregistré pour cet employé.
                </p>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">
                Cinq dernières transactions
              </h3>
              {dossier.transactions.length > 0 ? (
                <ul className="flex flex-col">
                  {dossier.transactions.map((transaction) => (
                    <li
                      key={transaction.id}
                      className="flex items-start justify-between gap-3 border-b border-border py-2 last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm text-text">{transaction.libelle}</p>
                        <p className="truncate text-xs text-text-dim tabular">
                          {POINTS_VENTE[transaction.pointVente]} ·{' '}
                          {formaterDateHeure(transaction.horodatage)}
                        </p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p
                          className={cx(
                            'text-sm font-medium tabular',
                            transaction.statut !== 'VALIDEE'
                              ? 'text-text-dim line-through'
                              : transaction.type === 'RECHARGE'
                                ? 'text-success'
                                : 'text-text',
                          )}
                        >
                          {transaction.type === 'RECHARGE' ? '+' : '−'}
                          {formaterMontant(transaction.montant)}
                        </p>
                        {transaction.statut !== 'VALIDEE' && (
                          <p className="text-xs text-danger">Refusée</p>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-text-dim">
                  Aucun mouvement sur le porte-monnaie de cet employé.
                </p>
              )}
            </section>
          </div>
        )}
      </Tiroir>
    </div>
  );
}
