/**
 * Parc de cartes RFID/NFC.
 *
 * La carte est le seul objet que le porteur manipule : elle porte à la fois
 * son habilitation d'accès et son porte-monnaie électronique. Suspendre ou
 * révoquer une carte coupe donc simultanément l'ouverture des zones et le
 * paiement — d'où la confirmation explicite avant chacune de ces opérations,
 * toutes deux scellées dans le journal d'audit.
 */

import { useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Ban,
  CalendarClock,
  CircleCheck,
  Coins,
  CreditCard,
  Plus,
  ShieldX,
  Wallet,
} from 'lucide-react';
import {
  Avatar,
  Bouton,
  Champ,
  Confirmation,
  Dialogue,
  EtatVide,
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
import { EtatRequete, SourceDonnees } from '@/components/ui';
import { useStore } from '@/store/useStore';
import { useApi } from '@/store/useApi';
import { useRequete } from '@/lib/useRequete';
import {
  cartes as cartesApi,
  messageErreur,
  versStatutCarte,
  type CarteParcApi,
} from '@/lib/api';
import {
  formaterDate,
  formaterDateHeure,
  formaterMontant,
  formaterNombre,
  initiales,
} from '@/lib/format';
import { hydraterDepuisApi } from '@/lib/hydraterDepuisApi';
import {
  MOTIFS_REFUS,
  NIVEAUX_SECURITE,
  POINTS_VENTE,
  type Carte,
  type NiveauSecurite,
  type StatutCarte,
} from '@/types';

/* ------------------------------------------------------------------ */
/* Référentiels et seuils d'affichage                                   */
/* ------------------------------------------------------------------ */

const STATUTS_CARTE: StatutCarte[] = ['ACTIVE', 'SUSPENDUE', 'REVOQUEE', 'PERDUE'];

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

const NIVEAUX: NiveauSecurite[] = [1, 2, 3, 4];

/** Une carte est signalée à renouveler dès qu'il lui reste moins d'un trimestre. */
const FENETRE_EXPIRATION_MS = 90 * 86_400_000;

/** En deçà, le porteur risque un refus « solde insuffisant » à la cantine. */
const SEUIL_SOLDE_BAS = 1000;

const MONTANTS_RAPIDES = [2000, 5000, 10000, 20000];

/* ------------------------------------------------------------------ */
/* Formulaires                                                          */
/* ------------------------------------------------------------------ */

interface FormulaireEmission {
  employeId: string;
  niveauHabilitation: string;
  plafondJournalier: string;
  soldeInitial: string;
}

type ErreursEmission = Partial<Record<keyof FormulaireEmission, string>>;

const EMISSION_VIDE: FormulaireEmission = {
  employeId: '',
  niveauHabilitation: '2',
  plafondJournalier: '15000',
  soldeInitial: '5000',
};

type TypeConfirmation = 'SUSPENSION' | 'REVOCATION';

/* ------------------------------------------------------------------ */
/* Écran                                                                */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* Révocation sur le serveur                                            */
/* ------------------------------------------------------------------ */

/**
 * Parc de cartes du serveur et révocation : `GET /cartes` puis
 * `POST /cartes/{id}/revoquer`.
 *
 * Opération irréversible côté serveur — une carte révoquée ne redevient
 * pas active, et l'API ne propose ni suspension ni réactivation. D'où la
 * confirmation, et le motif obligatoire d'au moins dix caractères : il
 * part dans le journal d'audit chaîné, où il constituera la trace de la
 * décision.
 *
 * La carte se choisit dans la liste servie par le serveur. L'identifiant
 * devait auparavant se saisir de mémoire : aucune route ne listait le
 * parc, `GET /cartes/moi` ne renvoyant que la carte du porteur du jeton.
 */
function ParcDistant() {
  const pousserToast = useStore((etat) => etat.pousserToast);
  const role = useApi((etat) => etat.utilisateur?.role ?? 'EMPLOYE');

  const [cible, setCible] = useState<CarteParcApi | null>(null);
  const [motif, setMotif] = useState('');
  const [enCours, setEnCours] = useState(false);

  const requete = useRequete((signal) => cartesApi.lister(undefined, signal), []);
  const parc = requete.donnees ?? [];

  const peutRevoquer = role === 'ADMIN_SECURITE';
  const motifValide = motif.trim().length >= 10;

  async function revoquer() {
    if (!cible) return;
    setEnCours(true);
    try {
      const carte = await cartesApi.revoquer(cible.id_carte, motif.trim());
      pousserToast(
        'succes',
        `Carte ${carte.uid} révoquée`,
        'Le motif est scellé dans la piste d’audit du serveur. La carte n’ouvrira plus aucune zone et ne réglera plus rien.',
      );
      setCible(null);
      setMotif('');
      requete.recharger();
      // Le store principal (utilisé par le dialogue d'émission plus bas
      // sur cette page) n'est hydraté qu'au login — sans ce rafraîchissement,
      // il continue de croire cette carte active après une vraie révocation.
      void hydraterDepuisApi();
    } catch (cause) {
      // 404 : carte inconnue. 409 : déjà révoquée ou suspendue. Deux cas
      // courants qui méritent le message du serveur, pas un libellé générique.
      pousserToast('erreur', 'Révocation refusée', messageErreur(cause));
    } finally {
      setEnCours(false);
    }
  }

  const colonnes: Array<Colonne<CarteParcApi>> = [
    {
      cle: 'uid',
      entete: 'Carte',
      valeurTri: (c) => c.uid,
      rendu: (c) => (
        <div className="flex flex-col gap-0.5">
          <Mono className="text-text">{c.uid}</Mono>
          <span className="text-xs text-text-dim">n° {c.id_carte}</span>
        </div>
      ),
    },
    {
      cle: 'porteur',
      entete: 'Porteur',
      valeurTri: (c) => c.nom,
      rendu: (c) => (
        <div className="flex flex-col gap-0.5">
          <span className="text-text">
            {c.prenom} {c.nom}
          </span>
          <span className="text-xs text-text-dim">{c.matricule}</span>
        </div>
      ),
    },
    {
      cle: 'solde',
      entete: 'Solde',
      aligne: 'droite',
      valeurTri: (c) => Number(c.solde),
      rendu: (c) => (
        <span className="tabular text-text">{formaterMontant(Number(c.solde))}</span>
      ),
    },
    {
      cle: 'statut',
      entete: 'Statut',
      valeurTri: (c) => c.statut,
      rendu: (c) => {
        const statut = versStatutCarte(c.statut);
        return <Etiquette ton={TONS_STATUT_CARTE[statut]}>{LIBELLES_STATUT_CARTE[statut]}</Etiquette>;
      },
    },
    {
      cle: 'actions',
      entete: 'Révocation',
      aligne: 'droite',
      rendu: (c) =>
        !peutRevoquer ? (
          <span className="text-xs text-text-dim">Lecture seule</span>
        ) : c.statut !== 'active' ? (
          <span className="text-xs text-text-dim">Déjà bloquée</span>
        ) : (
          <Bouton
            taille="sm"
            variante="danger"
            onClick={() => {
              setCible(c);
              setMotif('');
            }}
            iconeGauche={<ShieldX className="size-4" aria-hidden="true" />}
          >
            Révoquer
          </Bouton>
        ),
    },
  ];

  return (
    <>
      <Panneau
        titre="Parc de cartes du serveur"
        soustitre="GET /cartes — la révocation est définitive et réservée à l’administrateur sécurité."
        sansPadding
        actions={
          <div className="flex items-center gap-2">
            <SourceDonnees distante detail={`${parc.length}`} />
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
            lignes={parc}
            cleLigne={(c) => String(c.id_carte)}
            legende="Parc de cartes enregistré côté serveur"
            triInitial={{ cle: 'uid', sens: 'asc' }}
            videTitre="Aucune carte"
            videMessage="Le serveur ne connaît aucune carte."
          />
        </EtatRequete>
      </Panneau>

      <Dialogue
        ouvert={cible !== null}
        onFermer={() => setCible(null)}
        titre={cible ? `Révoquer la carte ${cible.uid} ?` : ''}
        taille="sm"
        pied={
          <>
            <Bouton variante="fantome" onClick={() => setCible(null)}>
              Annuler
            </Bouton>
            <Bouton
              variante="danger"
              chargement={enCours}
              disabled={!motifValide}
              onClick={() => void revoquer()}
            >
              Révoquer définitivement
            </Bouton>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <p className="text-sm leading-relaxed text-text-muted">
            La révocation est définitive côté serveur : aucune route ne permet de
            réactiver la carte. {cible ? `${cible.prenom} ${cible.nom}` : 'Le porteur'} ne
            pourra plus ni ouvrir de zone ni payer.
          </p>

          <Champ
            label="Motif de révocation"
            obligatoire
            aide="Dix caractères minimum : ce texte devient la trace d’audit de la décision."
          >
            {(proprietes) => (
              <Saisie
                {...proprietes}
                type="text"
                placeholder="Carte déclarée perdue par le porteur"
                value={motif}
                onChange={(evenement) => setMotif(evenement.target.value)}
              />
            )}
          </Champ>
        </div>
      </Dialogue>
    </>
  );
}

export default function Cartes() {
  const cartes = useStore((etat) => etat.cartes);
  const employes = useStore((etat) => etat.employes);
  const zones = useStore((etat) => etat.zones);
  const transactions = useStore((etat) => etat.transactions);
  const accesJournal = useStore((etat) => etat.accesJournal);
  const emettreCarte = useStore((etat) => etat.emettreCarte);
  const changerStatutCarte = useStore((etat) => etat.changerStatutCarte);
  const rechargerCarte = useStore((etat) => etat.rechargerCarte);
  const pousserToast = useStore((etat) => etat.pousserToast);
  const connecteApi = useApi((etat) => etat.jeton !== null);

  const idEmission = useId();
  const idRecharge = useId();

  /**
   * Horodatage de référence figé au montage : indicateurs et colonnes
   * d'expiration restent cohérents entre eux pendant toute la consultation.
   */
  const maintenant = useRef(Date.now()).current;

  /* Filtres */
  const [recherche, setRecherche] = useState('');
  const [filtreStatut, setFiltreStatut] = useState<'TOUS' | StatutCarte>('TOUS');
  /** « TOUS » ou le niveau d'habilitation sous forme de chaîne (valeur du select). */
  const [filtreNiveau, setFiltreNiveau] = useState('TOUS');

  /* Surfaces */
  const [selectionId, setSelectionId] = useState<string | null>(null);
  const [dialogueEmission, setDialogueEmission] = useState(false);
  const [emission, setEmission] = useState<FormulaireEmission>(EMISSION_VIDE);
  const [erreursEmission, setErreursEmission] = useState<ErreursEmission>({});
  const [rechargeId, setRechargeId] = useState<string | null>(null);
  const [montantRecharge, setMontantRecharge] = useState('5000');
  const [erreurRecharge, setErreurRecharge] = useState<string | undefined>(undefined);
  const [confirmation, setConfirmation] = useState<{
    carteId: string;
    type: TypeConfirmation;
  } | null>(null);

  /* ---------------------------------------------------------------- */
  /* Dérivations                                                       */
  /* ---------------------------------------------------------------- */

  const employeParId = useMemo(
    () => new Map(employes.map((employe) => [employe.id, employe])),
    [employes],
  );

  const nomZone = useMemo(
    () => new Map(zones.map((zone) => [zone.id, zone.nom])),
    [zones],
  );

  const indicateurs = useMemo(() => {
    let actives = 0;
    let bloquees = 0;
    let soldeTotal = 0;
    let soldeActives = 0;
    let expirantBientot = 0;

    for (const carte of cartes) {
      soldeTotal += carte.solde;
      if (carte.statut === 'ACTIVE') {
        actives += 1;
        soldeActives += carte.solde;
      } else {
        bloquees += 1;
      }
      // Une carte révoquée n'a plus vocation à être renouvelée.
      if (
        carte.statut !== 'REVOQUEE' &&
        new Date(carte.dateExpiration).getTime() - maintenant < FENETRE_EXPIRATION_MS
      ) {
        expirantBientot += 1;
      }
    }

    return { actives, bloquees, soldeTotal, soldeActives, expirantBientot };
  }, [cartes, maintenant]);

  const lignes = useMemo(() => {
    const requete = recherche.trim().toLowerCase();
    return cartes.filter((carte) => {
      if (filtreStatut !== 'TOUS' && carte.statut !== filtreStatut) return false;
      if (filtreNiveau !== 'TOUS' && String(carte.niveauHabilitation) !== filtreNiveau) {
        return false;
      }
      if (!requete) return true;

      const porteur = employeParId.get(carte.employeId);
      return (
        carte.uid.toLowerCase().includes(requete) ||
        (porteur !== undefined &&
          (porteur.nom.toLowerCase().includes(requete) ||
            porteur.prenom.toLowerCase().includes(requete) ||
            porteur.matricule.toLowerCase().includes(requete)))
      );
    });
  }, [cartes, recherche, filtreStatut, filtreNiveau, employeParId]);

  /** Une carte ne peut être émise que pour un employé qui n'en a pas déjà une valide. */
  const candidats = useMemo(() => {
    const pourvus = new Set(
      cartes.filter((carte) => carte.statut === 'ACTIVE').map((carte) => carte.employeId),
    );
    return employes
      .filter((employe) => !pourvus.has(employe.id))
      .sort((a, b) =>
        `${a.nom} ${a.prenom}`.localeCompare(`${b.nom} ${b.prenom}`, 'fr'),
      );
  }, [employes, cartes]);

  const selection = useMemo(
    () => cartes.find((carte) => carte.id === selectionId) ?? null,
    [cartes, selectionId],
  );

  /** Historique complet de la carte consultée dans le tiroir. */
  const dossier = useMemo(() => {
    if (!selection) return null;
    return {
      porteur: employeParId.get(selection.employeId) ?? null,
      transactions: transactions
        .filter((transaction) => transaction.carteUid === selection.uid)
        .slice(0, 10),
      badgeages: accesJournal
        .filter((acces) => acces.carteUid === selection.uid)
        .slice(0, 8),
    };
  }, [selection, transactions, accesJournal, employeParId]);

  const carteRecharge = useMemo(
    () => cartes.find((carte) => carte.id === rechargeId) ?? null,
    [cartes, rechargeId],
  );

  const carteConfirmation = useMemo(
    () => cartes.find((carte) => carte.id === confirmation?.carteId) ?? null,
    [cartes, confirmation],
  );

  /* ---------------------------------------------------------------- */
  /* Actions                                                           */
  /* ---------------------------------------------------------------- */

  const nomPorteur = (carte: Carte) => {
    const porteur = employeParId.get(carte.employeId);
    return porteur ? `${porteur.prenom} ${porteur.nom}` : 'porteur inconnu';
  };

  function ouvrirEmission() {
    setEmission(EMISSION_VIDE);
    setErreursEmission({});
    setDialogueEmission(true);
  }

  function ouvrirRecharge(carte: Carte) {
    setRechargeId(carte.id);
    setMontantRecharge('5000');
    setErreurRecharge(undefined);
    // Le tiroir se referme : deux surfaces modales superposées piégeraient
    // le focus l'une dans l'autre.
    setSelectionId(null);
  }

  async function soumettreEmission(evenement?: FormEvent) {
    evenement?.preventDefault();

    const trouvees: ErreursEmission = {};
    const plafond = Number(emission.plafondJournalier);
    const solde = Number(emission.soldeInitial);

    if (!emission.employeId) {
      trouvees.employeId = 'Sélectionnez l’employé destinataire de la carte.';
    }
    if (!Number.isFinite(plafond) || plafond <= 0) {
      trouvees.plafondJournalier =
        'Le plafond journalier doit être un montant supérieur à 0 F CFA.';
    }
    if (!Number.isFinite(solde) || solde < 0) {
      trouvees.soldeInitial = 'Le solde initial ne peut pas être négatif.';
    }

    setErreursEmission(trouvees);
    if (Object.keys(trouvees).length > 0) return;

    // Serveur réel : POST /cartes fait autorité, le plafond/niveau saisis
    // ici n'existent pas côté backend (pas encore de notion par carte) —
    // seuls le destinataire et le solde initial sont réellement transmis.
    // La liste réelle (ParcDistant, plus bas sur cette page) a son propre
    // bouton « recharger » pour voir la nouvelle carte apparaître.
    if (connecteApi) {
      const employeCible = employes.find((e) => e.id === emission.employeId);
      if (!employeCible) {
        pousserToast('erreur', 'Émission impossible', 'Employé introuvable.');
        return;
      }
      try {
        await cartesApi.emettre(employeCible.matricule, String(solde));
      } catch (cause) {
        pousserToast('erreur', 'Émission refusée', messageErreur(cause));
        return;
      }
      setDialogueEmission(false);
      pousserToast('succes', 'Carte émise', `Carte réelle créée pour ${employeCible.matricule}.`);
      void hydraterDepuisApi();
      return;
    }

    const carte = emettreCarte(emission.employeId, {
      plafondJournalier: plafond,
      niveauHabilitation: Number(emission.niveauHabilitation) as NiveauSecurite,
      soldeInitial: solde,
    });

    if (!carte) {
      pousserToast(
        'erreur',
        'Émission impossible',
        'L’employé sélectionné est introuvable. Rechargez l’écran puis réessayez.',
      );
      return;
    }

    setDialogueEmission(false);
    pousserToast(
      'succes',
      'Carte émise',
      `La carte ${carte.uid} est active pour ${nomPorteur(carte)} — habilitation niveau ${carte.niveauHabilitation}, plafond ${formaterMontant(carte.plafondJournalier)}.`,
    );
  }

  function soumettreRecharge(evenement?: FormEvent) {
    evenement?.preventDefault();
    if (!carteRecharge) return;

    const montant = Number(montantRecharge);
    if (!Number.isFinite(montant) || montant <= 0) {
      setErreurRecharge('Saisissez un montant supérieur à 0 F CFA.');
      return;
    }

    setErreurRecharge(undefined);
    rechargerCarte(carteRecharge.id, montant);
    setRechargeId(null);
    pousserToast(
      'succes',
      'Carte rechargée',
      `${formaterMontant(montant)} crédités sur la carte ${carteRecharge.uid} — nouveau solde ${formaterMontant(carteRecharge.solde + montant)}.`,
    );
  }

  function reactiver(carte: Carte) {
    changerStatutCarte(carte.id, 'ACTIVE');
    pousserToast(
      'succes',
      'Carte réactivée',
      `La carte ${carte.uid} de ${nomPorteur(carte)} ouvre de nouveau les zones autorisées et permet le paiement.`,
    );
  }

  function confirmerOperation() {
    if (!carteConfirmation || !confirmation) return;
    const carte = carteConfirmation;

    if (confirmation.type === 'SUSPENSION') {
      changerStatutCarte(carte.id, 'SUSPENDUE');
      pousserToast(
        'attention',
        'Carte suspendue',
        `La carte ${carte.uid} de ${nomPorteur(carte)} n’ouvre plus aucune zone et ne règle plus d’achat. Opération inscrite au journal d’audit.`,
      );
    } else {
      changerStatutCarte(carte.id, 'REVOQUEE');
      pousserToast(
        'attention',
        'Carte révoquée',
        `La carte ${carte.uid} de ${nomPorteur(carte)} est définitivement invalidée. Émettez une nouvelle carte pour rétablir ses droits.`,
      );
    }

    setConfirmation(null);
  }

  /* ---------------------------------------------------------------- */
  /* Colonnes                                                          */
  /* ---------------------------------------------------------------- */

  const colonnes = useMemo<Array<Colonne<Carte>>>(
    () => [
      {
        cle: 'uid',
        entete: 'UID',
        largeur: '7.5rem',
        valeurTri: (carte) => carte.uid,
        rendu: (carte) => (
          <Mono titre={`UID ${carte.uid}`} className="text-text">
            {carte.uid}
          </Mono>
        ),
      },
      {
        cle: 'porteur',
        entete: 'Porteur',
        valeurTri: (carte) => {
          const porteur = employeParId.get(carte.employeId);
          return porteur ? `${porteur.nom} ${porteur.prenom}` : 'zzz';
        },
        rendu: (carte) => {
          const porteur = employeParId.get(carte.employeId);
          if (!porteur) {
            return <span className="text-sm text-text-dim">Porteur inconnu</span>;
          }
          return (
            <div className="flex items-center gap-3">
              <Avatar initiales={initiales(porteur.prenom, porteur.nom)} taille="sm" />
              <div className="min-w-0">
                <p className="truncate font-medium text-text">
                  {porteur.prenom} {porteur.nom}
                </p>
                <p className="truncate text-xs text-text-dim">{porteur.service}</p>
              </div>
            </div>
          );
        },
      },
      {
        cle: 'statut',
        entete: 'Statut',
        largeur: '8rem',
        valeurTri: (carte) => LIBELLES_STATUT_CARTE[carte.statut],
        rendu: (carte) => (
          <Etiquette ton={TONS_STATUT_CARTE[carte.statut]} pastille>
            {LIBELLES_STATUT_CARTE[carte.statut]}
          </Etiquette>
        ),
      },
      {
        cle: 'solde',
        entete: 'Solde',
        aligne: 'droite',
        largeur: '8rem',
        valeurTri: (carte) => carte.solde,
        rendu: (carte) => (
          <>
            <span
              className={cx(
                'tabular',
                carte.solde < SEUIL_SOLDE_BAS ? 'font-medium text-warning' : 'text-text',
              )}
            >
              {formaterMontant(carte.solde)}
            </span>
            {carte.solde < SEUIL_SOLDE_BAS && (
              <span className="block text-xs text-warning">Solde bas</span>
            )}
          </>
        ),
      },
      {
        cle: 'plafond',
        entete: 'Plafond / jour',
        aligne: 'droite',
        largeur: '8rem',
        secondaire: true,
        valeurTri: (carte) => carte.plafondJournalier,
        rendu: (carte) => (
          <span className="tabular text-text-muted">
            {formaterMontant(carte.plafondJournalier)}
          </span>
        ),
      },
      {
        cle: 'habilitation',
        entete: 'Habilitation',
        largeur: '9rem',
        valeurTri: (carte) => carte.niveauHabilitation,
        rendu: (carte) => (
          <NiveauZone
            niveau={carte.niveauHabilitation}
            libelle={NIVEAUX_SECURITE[carte.niveauHabilitation].libelle}
          />
        ),
      },
      {
        cle: 'expiration',
        entete: 'Expiration',
        largeur: '8rem',
        valeurTri: (carte) => carte.dateExpiration,
        rendu: (carte) => {
          const restant = new Date(carte.dateExpiration).getTime() - maintenant;
          const expiree = restant < 0;
          const proche = !expiree && restant < FENETRE_EXPIRATION_MS;
          return (
            <>
              <span
                className={cx(
                  'tabular',
                  expiree || proche ? 'text-danger' : 'text-text-muted',
                )}
              >
                {formaterDate(carte.dateExpiration)}
              </span>
              {/* Le mot double la couleur : le sens ne repose jamais sur elle seule. */}
              {expiree && <span className="block text-xs text-danger">Expirée</span>}
              {proche && (
                <span className="block text-xs text-danger">À renouveler</span>
              )}
            </>
          );
        },
      },
      {
        cle: 'compteur',
        entete: 'Auth.',
        aligne: 'droite',
        largeur: '6rem',
        secondaire: true,
        valeurTri: (carte) => carte.compteurAuth,
        rendu: (carte) => (
          <span className="tabular text-text-muted">
            {formaterNombre(carte.compteurAuth)}
          </span>
        ),
      },
      {
        cle: 'actions',
        entete: 'Actions',
        aligne: 'droite',
        largeur: '10rem',
        rendu: (carte) => {
          const revoquee = carte.statut === 'REVOQUEE';
          const reactivable = carte.statut === 'SUSPENDUE' || carte.statut === 'PERDUE';
          const porteur = nomPorteur(carte);

          return (
            // Le clavier aussi doit rester dans les boutons : sans cela, la
            // touche Entrée déclencherait en plus l'ouverture du tiroir.
            <div
              className="flex items-center justify-end gap-0.5"
              onKeyDown={(evenement) => evenement.stopPropagation()}
            >
              <Bouton
                taille="sm"
                variante="fantome"
                aria-label={`Recharger la carte ${carte.uid} de ${porteur}`}
                title="Recharger"
                disabled={revoquee || carte.statut === 'PERDUE'}
                onClick={(evenement) => {
                  evenement.stopPropagation();
                  ouvrirRecharge(carte);
                }}
                iconeGauche={<Wallet className="size-4" aria-hidden="true" />}
              />
              <Bouton
                taille="sm"
                variante="fantome"
                aria-label={
                  reactivable
                    ? `Réactiver la carte ${carte.uid} de ${porteur}`
                    : `Suspendre la carte ${carte.uid} de ${porteur}`
                }
                title={reactivable ? 'Réactiver' : 'Suspendre'}
                disabled={revoquee}
                onClick={(evenement) => {
                  evenement.stopPropagation();
                  if (reactivable) reactiver(carte);
                  else setConfirmation({ carteId: carte.id, type: 'SUSPENSION' });
                }}
                iconeGauche={
                  reactivable ? (
                    <CircleCheck className="size-4" aria-hidden="true" />
                  ) : (
                    <Ban className="size-4" aria-hidden="true" />
                  )
                }
              />
              <Bouton
                taille="sm"
                variante="danger"
                aria-label={`Révoquer définitivement la carte ${carte.uid} de ${porteur}`}
                title="Révoquer"
                disabled={revoquee}
                onClick={(evenement) => {
                  evenement.stopPropagation();
                  setConfirmation({ carteId: carte.id, type: 'REVOCATION' });
                }}
                iconeGauche={<ShieldX className="size-4" aria-hidden="true" />}
              />
            </div>
          );
        },
      },
    ],
    // Les gestionnaires appelés ici ne se referment que sur des références
    // stables : actions du store, fonctions d'état React et l'index mémoïsé
    // des employés — recalculer les colonnes à chaque rendu serait inutile.
    [employeParId, maintenant],
  );

  /* ---------------------------------------------------------------- */
  /* Rendu                                                             */
  /* ---------------------------------------------------------------- */

  const soldeApresRecharge = carteRecharge
    ? carteRecharge.solde + Math.max(0, Number(montantRecharge) || 0)
    : 0;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-muted">
          Émission, habilitation, rechargement et blocage des cartes RFID/NFC du site.
        </p>
        <Bouton
          variante="primaire"
          onClick={ouvrirEmission}
          iconeGauche={<Plus className="size-4" aria-hidden="true" />}
        >
          Émettre une carte
        </Bouton>
      </div>

      {connecteApi && <ParcDistant />}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Indicateur
          libelle="Cartes actives"
          valeur={indicateurs.actives}
          unite={`/ ${cartes.length}`}
          ton="succes"
          detail="Ouvrent les zones et règlent les achats"
          icone={<CreditCard className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Cartes bloquées"
          valeur={indicateurs.bloquees}
          ton={indicateurs.bloquees > 0 ? 'attention' : 'neutre'}
          detail="Suspendues, révoquées ou déclarées perdues"
          icone={<Ban className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Solde en circulation"
          valeur={formaterMontant(indicateurs.soldeTotal)}
          detail={`Dont ${formaterMontant(indicateurs.soldeActives)} sur cartes actives`}
          icone={<Coins className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Expirent sous 90 jours"
          valeur={indicateurs.expirantBientot}
          unite="cartes"
          ton={indicateurs.expirantBientot > 0 ? 'attention' : 'succes'}
          detail="À renouveler avant échéance"
          icone={<CalendarClock className="size-4" aria-hidden="true" />}
        />
      </div>

      <Panneau
        titre="Parc de cartes"
        soustitre={`${lignes.length} carte(s) affichée(s) sur ${cartes.length}`}
        sansPadding
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3 sm:px-5">
          <Recherche
            valeur={recherche}
            onChange={setRecherche}
            label="Rechercher une carte par UID ou par porteur"
            placeholder="UID, nom du porteur, matricule…"
            className="min-w-56 flex-1"
          />

          <div className="w-full sm:w-48">
            <Liste
              aria-label="Filtrer par statut de carte"
              value={filtreStatut}
              onChange={(e) => setFiltreStatut(e.target.value as 'TOUS' | StatutCarte)}
            >
              <option value="TOUS">Tous les statuts</option>
              {STATUTS_CARTE.map((statut) => (
                <option key={statut} value={statut}>
                  {LIBELLES_STATUT_CARTE[statut]}
                </option>
              ))}
            </Liste>
          </div>

          <div className="w-full sm:w-60">
            <Liste
              aria-label="Filtrer par niveau d’habilitation"
              value={filtreNiveau}
              onChange={(e) => setFiltreNiveau(e.target.value)}
            >
              <option value="TOUS">Toutes les habilitations</option>
              {NIVEAUX.map((niveau) => (
                <option key={niveau} value={String(niveau)}>
                  Niveau {niveau} — {NIVEAUX_SECURITE[niveau].libelle}
                </option>
              ))}
            </Liste>
          </div>
        </div>

        <Tableau
          colonnes={colonnes}
          lignes={lignes}
          cleLigne={(carte) => carte.id}
          onLigneClick={(carte) => setSelectionId(carte.id)}
          legende="Parc de cartes RFID/NFC : UID, porteur, statut, solde, plafond, habilitation, expiration et compteur d’authentification"
          videTitre="Aucune carte"
          videMessage="Aucune carte ne correspond à la recherche ou aux filtres sélectionnés. Élargissez les critères ou émettez une nouvelle carte."
          triInitial={{ cle: 'porteur', sens: 'asc' }}
        />
      </Panneau>

      {/* ------------------------------------------------------------ */}
      {/* Émission                                                      */}
      {/* ------------------------------------------------------------ */}

      <Dialogue
        ouvert={dialogueEmission}
        onFermer={() => setDialogueEmission(false)}
        titre="Émettre une carte"
        description="L’UID et l’empreinte de clé sont générés par la PKI au moment de l’émission ; la carte est valable trois ans."
        pied={
          <>
            <Bouton variante="fantome" onClick={() => setDialogueEmission(false)}>
              Annuler
            </Bouton>
            <Bouton
              type="submit"
              form={idEmission}
              variante="primaire"
              disabled={candidats.length === 0}
            >
              Émettre la carte
            </Bouton>
          </>
        }
      >
        {candidats.length === 0 ? (
          <EtatVide
            titre="Tout l’effectif est équipé"
            message="Chaque employé dispose déjà d’une carte active. Révoquez une carte existante ou créez une nouvelle fiche employé pour pouvoir en émettre une."
            icone={<CreditCard className="size-8" aria-hidden="true" />}
          />
        ) : (
          <form
            id={idEmission}
            onSubmit={soumettreEmission}
            noValidate
            className="grid gap-4 sm:grid-cols-2"
          >
            <div className="sm:col-span-2">
              <Champ
                label="Employé destinataire"
                obligatoire
                erreur={erreursEmission.employeId}
                aide={`${candidats.length} employé(s) sans carte active.`}
              >
                {(proprietes) => (
                  <Liste
                    {...proprietes}
                    value={emission.employeId}
                    onChange={(e) =>
                      setEmission((courant) => ({ ...courant, employeId: e.target.value }))
                    }
                  >
                    <option value="">Sélectionner un employé…</option>
                    {candidats.map((employe) => (
                      <option key={employe.id} value={employe.id}>
                        {employe.nom} {employe.prenom} — {employe.matricule} (
                        {employe.service})
                      </option>
                    ))}
                  </Liste>
                )}
              </Champ>
            </div>

            <div className="sm:col-span-2">
              <Champ
                label="Niveau d’habilitation"
                obligatoire
                aide={
                  NIVEAUX_SECURITE[Number(emission.niveauHabilitation) as NiveauSecurite]
                    .description
                }
              >
                {(proprietes) => (
                  <Liste
                    {...proprietes}
                    value={emission.niveauHabilitation}
                    onChange={(e) =>
                      setEmission((courant) => ({
                        ...courant,
                        niveauHabilitation: e.target.value,
                      }))
                    }
                  >
                    {NIVEAUX.map((niveau) => (
                      <option key={niveau} value={String(niveau)}>
                        Niveau {niveau} — {NIVEAUX_SECURITE[niveau].libelle}
                      </option>
                    ))}
                  </Liste>
                )}
              </Champ>
            </div>

            <Champ
              label="Plafond journalier (F CFA)"
              obligatoire
              erreur={erreursEmission.plafondJournalier}
              aide="Montant maximal dépensable en une journée."
            >
              {(proprietes) => (
                <Saisie
                  {...proprietes}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={500}
                  className="tabular"
                  value={emission.plafondJournalier}
                  onChange={(e) =>
                    setEmission((courant) => ({
                      ...courant,
                      plafondJournalier: e.target.value,
                    }))
                  }
                />
              )}
            </Champ>

            <Champ
              label="Solde initial (F CFA)"
              obligatoire
              erreur={erreursEmission.soldeInitial}
              aide="Crédit chargé sur le porte-monnaie à la remise de la carte."
            >
              {(proprietes) => (
                <Saisie
                  {...proprietes}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={500}
                  className="tabular"
                  value={emission.soldeInitial}
                  onChange={(e) =>
                    setEmission((courant) => ({ ...courant, soldeInitial: e.target.value }))
                  }
                />
              )}
            </Champ>
          </form>
        )}
      </Dialogue>

      {/* ------------------------------------------------------------ */}
      {/* Recharge                                                      */}
      {/* ------------------------------------------------------------ */}

      <Dialogue
        ouvert={carteRecharge !== null}
        onFermer={() => setRechargeId(null)}
        titre="Recharger le porte-monnaie"
        description={
          carteRecharge
            ? `Carte ${carteRecharge.uid} — ${nomPorteur(carteRecharge)}`
            : undefined
        }
        taille="sm"
        pied={
          <>
            <Bouton variante="fantome" onClick={() => setRechargeId(null)}>
              Annuler
            </Bouton>
            <Bouton type="submit" form={idRecharge} variante="primaire">
              Créditer la carte
            </Bouton>
          </>
        }
      >
        {carteRecharge && (
          <form
            id={idRecharge}
            onSubmit={soumettreRecharge}
            noValidate
            className="flex flex-col gap-4"
          >
            <Champ
              label="Montant à créditer (F CFA)"
              obligatoire
              erreur={erreurRecharge}
              aide="Le rechargement est enregistré comme une transaction au guichet."
            >
              {(proprietes) => (
                <Saisie
                  {...proprietes}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={500}
                  className="tabular"
                  value={montantRecharge}
                  onChange={(e) => setMontantRecharge(e.target.value)}
                />
              )}
            </Champ>

            <div className="flex flex-wrap gap-2">
              {MONTANTS_RAPIDES.map((montant) => (
                <Bouton
                  key={montant}
                  taille="sm"
                  variante="secondaire"
                  onClick={() => {
                    setMontantRecharge(String(montant));
                    setErreurRecharge(undefined);
                  }}
                >
                  + {formaterMontant(montant)}
                </Bouton>
              ))}
            </div>

            <dl className="rounded-lg border border-border bg-surface-2 px-3 py-1">
              <LigneDefinition libelle="Solde avant recharge">
                <span className="tabular">{formaterMontant(carteRecharge.solde)}</span>
              </LigneDefinition>
              <LigneDefinition libelle="Solde après recharge">
                <span className="tabular text-accent">
                  {formaterMontant(soldeApresRecharge)}
                </span>
              </LigneDefinition>
              <LigneDefinition libelle="Plafond journalier">
                <span className="tabular text-text-muted">
                  {formaterMontant(carteRecharge.plafondJournalier)}
                </span>
              </LigneDefinition>
            </dl>
          </form>
        )}
      </Dialogue>

      {/* ------------------------------------------------------------ */}
      {/* Confirmations des opérations bloquantes                       */}
      {/* ------------------------------------------------------------ */}

      <Confirmation
        ouvert={carteConfirmation !== null && confirmation?.type === 'SUSPENSION'}
        onFermer={() => setConfirmation(null)}
        onConfirmer={confirmerOperation}
        titre="Suspendre cette carte ?"
        libelleConfirmation="Suspendre la carte"
        message={
          carteConfirmation
            ? `La carte ${carteConfirmation.uid} de ${nomPorteur(carteConfirmation)} sera immédiatement suspendue : elle ne pourra plus ouvrir aucune zone ni régler d’achat, et son porteur sera refusé à chaque lecteur. Le solde de ${formaterMontant(carteConfirmation.solde)} reste acquis et l’opération est tracée dans le journal d’audit. Une réactivation reste possible à tout moment.`
            : ''
        }
      />

      <Confirmation
        ouvert={carteConfirmation !== null && confirmation?.type === 'REVOCATION'}
        onFermer={() => setConfirmation(null)}
        onConfirmer={confirmerOperation}
        titre="Révoquer définitivement cette carte ?"
        libelleConfirmation="Révoquer la carte"
        message={
          carteConfirmation
            ? `La carte ${carteConfirmation.uid} de ${nomPorteur(carteConfirmation)} sera révoquée : elle ne pourra plus ouvrir aucune zone ni régler d’achat, et l’opération est tracée dans le journal d’audit. Cette action est irréversible — la carte ne peut pas être réactivée : il faudra en émettre une nouvelle pour rétablir les droits du porteur.`
            : ''
        }
      />

      {/* ------------------------------------------------------------ */}
      {/* Tiroir de consultation                                        */}
      {/* ------------------------------------------------------------ */}

      <Tiroir
        ouvert={selection !== null}
        onFermer={() => setSelectionId(null)}
        titre={selection ? `Carte ${selection.uid}` : ''}
        soustitre={
          dossier?.porteur
            ? `${dossier.porteur.prenom} ${dossier.porteur.nom} — ${dossier.porteur.service}`
            : undefined
        }
        pied={
          selection ? (
            <>
              <Bouton variante="fantome" onClick={() => setSelectionId(null)}>
                Fermer
              </Bouton>
              <Bouton
                variante="primaire"
                disabled={selection.statut === 'REVOQUEE' || selection.statut === 'PERDUE'}
                onClick={() => ouvrirRecharge(selection)}
                iconeGauche={<Wallet className="size-4" aria-hidden="true" />}
              >
                Recharger
              </Bouton>
            </>
          ) : undefined
        }
      >
        {selection && dossier && (
          <div className="flex flex-col gap-6">
            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">Carte</h3>
              <dl>
                <LigneDefinition libelle="UID RFID/NFC">
                  <Mono titre={selection.uid}>{selection.uid}</Mono>
                </LigneDefinition>
                <LigneDefinition libelle="Statut">
                  <Etiquette ton={TONS_STATUT_CARTE[selection.statut]} pastille>
                    {LIBELLES_STATUT_CARTE[selection.statut]}
                  </Etiquette>
                </LigneDefinition>
                <LigneDefinition libelle="Solde du porte-monnaie">
                  <span
                    className={cx(
                      'tabular',
                      selection.solde < SEUIL_SOLDE_BAS && 'text-warning',
                    )}
                  >
                    {formaterMontant(selection.solde)}
                    {selection.solde < SEUIL_SOLDE_BAS && ' — solde bas'}
                  </span>
                </LigneDefinition>
                <LigneDefinition libelle="Plafond journalier">
                  <span className="tabular">
                    {formaterMontant(selection.plafondJournalier)}
                  </span>
                </LigneDefinition>
                <LigneDefinition libelle="Habilitation">
                  <NiveauZone
                    niveau={selection.niveauHabilitation}
                    libelle={NIVEAUX_SECURITE[selection.niveauHabilitation].libelle}
                  />
                </LigneDefinition>
                <LigneDefinition libelle="Date d’émission">
                  <span className="tabular">{formaterDate(selection.dateEmission)}</span>
                </LigneDefinition>
                <LigneDefinition libelle="Date d’expiration">
                  <span className="tabular">{formaterDate(selection.dateExpiration)}</span>
                </LigneDefinition>
                <LigneDefinition libelle="Compteur d’authentification">
                  <span className="tabular">{formaterNombre(selection.compteurAuth)}</span>
                </LigneDefinition>
                <LigneDefinition libelle="Empreinte de clé (PKI)">
                  <Mono titre={selection.empreinteCle}>{selection.empreinteCle}</Mono>
                </LigneDefinition>
              </dl>
              <p className="mt-2 text-xs leading-relaxed text-text-dim">
                Le compteur d’authentification est incrémenté à chaque lecture : une
                valeur incohérente avec l’ancienneté de la carte trahit une duplication.
              </p>
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">Porteur</h3>
              {dossier.porteur ? (
                <>
                  <div className="mb-2 flex items-center gap-3">
                    <Avatar
                      initiales={initiales(dossier.porteur.prenom, dossier.porteur.nom)}
                      taille="lg"
                    />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-text">
                        {dossier.porteur.prenom} {dossier.porteur.nom}
                      </p>
                      <p className="truncate text-sm text-text-dim">
                        {dossier.porteur.poste}
                      </p>
                    </div>
                  </div>
                  <dl>
                    <LigneDefinition libelle="Matricule">
                      <Mono>{dossier.porteur.matricule}</Mono>
                    </LigneDefinition>
                    <LigneDefinition libelle="Service">
                      {dossier.porteur.service}
                    </LigneDefinition>
                    <LigneDefinition libelle="Horaires de référence">
                      <span className="tabular">
                        {dossier.porteur.horaireDebut} à {dossier.porteur.horaireFin}
                      </span>
                    </LigneDefinition>
                    <LigneDefinition libelle="Statut de l’employé">
                      <Etiquette
                        ton={
                          dossier.porteur.statut === 'ACTIF'
                            ? 'succes'
                            : dossier.porteur.statut === 'SUSPENDU'
                              ? 'attention'
                              : 'neutre'
                        }
                      >
                        {dossier.porteur.statut === 'ACTIF'
                          ? 'Actif'
                          : dossier.porteur.statut === 'SUSPENDU'
                            ? 'Suspendu'
                            : 'Sorti des effectifs'}
                      </Etiquette>
                    </LigneDefinition>
                  </dl>
                </>
              ) : (
                <p className="text-sm text-text-dim">
                  Aucun employé n’est rattaché à cette carte : elle doit être révoquée.
                </p>
              )}
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">
                Dix dernières transactions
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
                              : transaction.type === 'PAIEMENT'
                                ? 'text-text'
                                : 'text-success',
                          )}
                        >
                          {transaction.type === 'PAIEMENT' ? '−' : '+'}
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
                  Aucun mouvement enregistré sur ce porte-monnaie.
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
                      <Etiquette ton={acces.resultat === 'AUTORISE' ? 'succes' : 'danger'}>
                        {acces.resultat === 'AUTORISE' ? 'Autorisé' : 'Refusé'}
                      </Etiquette>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-text-dim">
                  Cette carte n’a encore été présentée à aucun lecteur.
                </p>
              )}
            </section>
          </div>
        )}
      </Tiroir>
    </div>
  );
}
