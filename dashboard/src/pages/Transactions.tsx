/**
 * Monétique interne — journal du porte-monnaie électronique.
 *
 * Les indicateurs et la répartition suivent les filtres actifs, tandis que
 * la tendance et le classement des consommateurs restent calculés sur
 * l'historique complet : ils servent de référence stable pour situer la
 * sélection courante.
 */

import { useMemo, useState } from 'react';
import { CreditCard, Receipt, ShoppingCart, Sparkles, Store, Wallet, XCircle } from 'lucide-react';
import {
  Avatar,
  EtatVide,
  Etiquette,
  Indicateur,
  JaugeScore,
  LigneDefinition,
  Liste,
  Mono,
  Panneau,
  Recherche,
  Tableau,
  Tiroir,
  cx,
} from '@/components/ui';
import type { Colonne, TonEtiquette } from '@/components/ui';
import { AireMonetique } from '@/components/charts';
import { useStore } from '@/store/useStore';
import { tendanceMonetique, topDepenses } from '@/store/selectors';
import { formaterDateHeure, formaterMontant, initiales } from '@/lib/format';
import {
  MOTIFS_REFUS_TRANSACTION,
  POINTS_VENTE,
  TYPES_ALERTE,
} from '@/types';
import type {
  Gravite,
  PointVente,
  StatutTransaction,
  Transaction,
  TypeTransaction,
} from '@/types';

/* ------------------------------------------------------------------ */
/* Libellés locaux                                                      */
/* ------------------------------------------------------------------ */

const LIBELLES_TYPE: Record<TypeTransaction, string> = {
  PAIEMENT: 'Paiement',
  RECHARGE: 'Recharge',
  REMBOURSEMENT: 'Remboursement',
};

const LIBELLES_STATUT: Record<StatutTransaction, string> = {
  VALIDEE: 'Validée',
  REFUSEE: 'Refusée',
  EN_ATTENTE: 'En attente',
};

const TONS_STATUT: Record<StatutTransaction, TonEtiquette> = {
  VALIDEE: 'succes',
  REFUSEE: 'danger',
  EN_ATTENTE: 'attention',
};

const LIBELLES_GRAVITE: Record<Gravite, string> = {
  FAIBLE: 'Faible',
  MOYENNE: 'Moyenne',
  ELEVEE: 'Élevée',
  CRITIQUE: 'Critique',
};

const TONS_GRAVITE: Record<Gravite, TonEtiquette> = {
  FAIBLE: 'neutre',
  MOYENNE: 'info',
  ELEVEE: 'attention',
  CRITIQUE: 'danger',
};

type Periode = '24h' | '7j' | '30j' | 'tout';

const PERIODES: Record<Periode, { libelle: string; heures: number | null }> = {
  '24h': { libelle: 'Dernières 24 h', heures: 24 },
  '7j': { libelle: '7 derniers jours', heures: 24 * 7 },
  '30j': { libelle: '30 derniers jours', heures: 24 * 30 },
  tout: { libelle: 'Tout l’historique', heures: null },
};

/** Une recharge crédite le porte-monnaie, un paiement le débite. */
const estCredit = (type: TypeTransaction) => type !== 'PAIEMENT';

export default function Transactions() {
  const transactions = useStore((etat) => etat.transactions);
  const employes = useStore((etat) => etat.employes);
  const cartes = useStore((etat) => etat.cartes);
  const alertes = useStore((etat) => etat.alertes);

  const [recherche, setRecherche] = useState('');
  const [type, setType] = useState<TypeTransaction | 'tous'>('tous');
  const [pointVente, setPointVente] = useState<PointVente | 'tous'>('tous');
  const [statut, setStatut] = useState<StatutTransaction | 'tous'>('tous');
  const [periode, setPeriode] = useState<Periode>('30j');
  const [selection, setSelection] = useState<Transaction | null>(null);

  const indexEmployes = useMemo(
    () => new Map(employes.map((e) => [e.id, e])),
    [employes],
  );

  const filtrees = useMemo(() => {
    const terme = recherche.trim().toLowerCase();
    const heures = PERIODES[periode].heures;
    const limite = heures === null ? null : Date.now() - heures * 3_600_000;

    return transactions.filter((t) => {
      if (limite !== null && new Date(t.horodatage).getTime() < limite) return false;
      if (type !== 'tous' && t.type !== type) return false;
      if (pointVente !== 'tous' && t.pointVente !== pointVente) return false;
      if (statut !== 'tous' && t.statut !== statut) return false;
      if (!terme) return true;

      const employe = indexEmployes.get(t.employeId);
      const porteur = employe
        ? `${employe.prenom} ${employe.nom} ${employe.matricule}`.toLowerCase()
        : '';

      return (
        t.reference.toLowerCase().includes(terme) ||
        t.carteUid.toLowerCase().includes(terme) ||
        porteur.includes(terme)
      );
    });
  }, [transactions, recherche, type, pointVente, statut, periode, indexEmployes]);

  const indicateurs = useMemo(() => {
    const paiementsValides = filtrees.filter(
      (t) => t.type === 'PAIEMENT' && t.statut === 'VALIDEE',
    );
    const recharges = filtrees.filter((t) => t.type === 'RECHARGE');
    const encaisse = paiementsValides.reduce((somme, t) => somme + t.montant, 0);
    const refusees = filtrees.filter((t) => t.statut === 'REFUSEE').length;

    return {
      operations: filtrees.length,
      encaisse,
      panierMoyen: paiementsValides.length
        ? Math.round(encaisse / paiementsValides.length)
        : 0,
      paiementsValides: paiementsValides.length,
      recharges: recharges.length,
      montantRecharge: recharges
        .filter((t) => t.statut === 'VALIDEE')
        .reduce((somme, t) => somme + t.montant, 0),
      tauxRefus: filtrees.length ? (refusees / filtrees.length) * 100 : 0,
      refusees,
    };
  }, [filtrees]);

  const tendance = useMemo(() => tendanceMonetique(transactions, 14), [transactions]);

  const consommateurs = useMemo(
    () => topDepenses(employes, transactions, 5),
    [employes, transactions],
  );

  const repartition = useMemo(() => {
    const cles = Object.keys(POINTS_VENTE) as PointVente[];
    return cles
      .map((cle) => {
        const duPoint = filtrees.filter((t) => t.pointVente === cle);
        return {
          cle,
          libelle: POINTS_VENTE[cle],
          operations: duPoint.length,
          montant: duPoint
            .filter((t) => t.statut === 'VALIDEE')
            .reduce((somme, t) => somme + t.montant, 0),
        };
      })
      .sort((a, b) => b.montant - a.montant);
  }, [filtrees]);

  const colonnes = useMemo<Array<Colonne<Transaction>>>(
    () => [
      {
        cle: 'horodatage',
        entete: 'Horodatage',
        largeur: '10rem',
        valeurTri: (t) => t.horodatage,
        rendu: (t) => (
          <span className="tabular whitespace-nowrap text-text-muted">
            {formaterDateHeure(t.horodatage)}
          </span>
        ),
      },
      {
        cle: 'reference',
        entete: 'Référence',
        rendu: (t) => <Mono className="text-text-muted">{t.reference}</Mono>,
      },
      {
        cle: 'porteur',
        entete: 'Porteur',
        rendu: (t) => {
          const employe = indexEmployes.get(t.employeId);
          return (
            <span className="flex items-center gap-2.5">
              <Avatar
                initiales={
                  employe ? initiales(employe.prenom, employe.nom) : '??'
                }
                taille="sm"
              />
              <span className="min-w-0">
                <span className="block truncate font-medium text-text">
                  {employe ? `${employe.prenom} ${employe.nom}` : 'Porteur inconnu'}
                </span>
                <Mono className="block text-xs text-text-dim">{t.carteUid}</Mono>
              </span>
            </span>
          );
        },
      },
      {
        cle: 'type',
        entete: 'Type',
        rendu: (t) => (
          <Etiquette ton={t.type === 'RECHARGE' ? 'info' : 'neutre'}>
            {LIBELLES_TYPE[t.type]}
          </Etiquette>
        ),
      },
      {
        cle: 'libelle',
        entete: 'Libellé',
        rendu: (t) => <span className="text-text-muted">{t.libelle}</span>,
      },
      {
        cle: 'pointVente',
        entete: 'Point de vente',
        secondaire: true,
        rendu: (t) => (
          <span className="block">
            <span className="block text-text-muted">{POINTS_VENTE[t.pointVente]}</span>
            <Mono className="block text-xs text-text-dim">{t.terminalId}</Mono>
          </span>
        ),
      },
      {
        cle: 'montant',
        entete: 'Montant',
        aligne: 'droite',
        valeurTri: (t) => t.montant,
        rendu: (t) => (
          <span
            className={cx(
              'font-medium tabular whitespace-nowrap',
              estCredit(t.type) ? 'text-success' : 'text-text',
            )}
          >
            {estCredit(t.type) ? '+' : '−'} {formaterMontant(t.montant)}
          </span>
        ),
      },
      {
        cle: 'soldeApres',
        entete: 'Solde après',
        aligne: 'droite',
        secondaire: true,
        rendu: (t) => (
          <span className="tabular whitespace-nowrap text-text-dim">
            {formaterMontant(t.soldeApres)}
          </span>
        ),
      },
      {
        cle: 'statut',
        entete: 'Statut',
        rendu: (t) => (
          <span className="flex flex-col items-start gap-1">
            <Etiquette ton={TONS_STATUT[t.statut]} pastille>
              {LIBELLES_STATUT[t.statut]}
            </Etiquette>
            {t.motifRefus && (
              <span className="text-xs leading-tight text-text-dim">
                {MOTIFS_REFUS_TRANSACTION[t.motifRefus]}
              </span>
            )}
          </span>
        ),
      },
      {
        cle: 'scoreIA',
        entete: 'Score IA',
        largeur: '7rem',
        rendu: (t) =>
          t.scoreIA > 0 ? (
            <JaugeScore score={t.scoreIA} />
          ) : (
            <span className="text-text-dim">—</span>
          ),
      },
    ],
    [indexEmployes],
  );

  const maxDepense = consommateurs[0]?.total ?? 0;
  const maxPointVente = repartition[0]?.montant ?? 0;

  const porteur = selection ? (indexEmployes.get(selection.employeId) ?? null) : null;
  const carte = selection
    ? (cartes.find((c) => c.uid === selection.carteUid) ?? null)
    : null;
  // L'alerte IA référence l'événement source par son identifiant.
  const alerteLiee = selection
    ? (alertes.find((a) => a.evenementId === selection.id) ?? null)
    : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Indicateur
          libelle="Opérations"
          valeur={indicateurs.operations}
          unite="au total"
          detail={PERIODES[periode].libelle.toLowerCase()}
          icone={<Receipt className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Montant encaissé"
          valeur={formaterMontant(indicateurs.encaisse)}
          detail={`${indicateurs.paiementsValides} paiements validés`}
          ton="succes"
          icone={<Wallet className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Panier moyen"
          valeur={formaterMontant(indicateurs.panierMoyen)}
          detail="Par paiement validé"
          icone={<ShoppingCart className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Rechargements"
          valeur={indicateurs.recharges}
          unite="opérations"
          detail={`${formaterMontant(indicateurs.montantRecharge)} crédités`}
          ton="info"
          icone={<CreditCard className="size-4" aria-hidden="true" />}
        />
        <Indicateur
          libelle="Taux de refus"
          valeur={`${indicateurs.tauxRefus.toFixed(1)} %`}
          detail={`${indicateurs.refusees} opérations refusées`}
          ton={indicateurs.tauxRefus > 10 ? 'danger' : 'neutre'}
          icone={<XCircle className="size-4" aria-hidden="true" />}
        />
      </div>

      <div className="rounded-card border border-border bg-surface p-4 shadow-raised">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-[minmax(13rem,1.5fr)_repeat(4,1fr)]">
          <Recherche
            valeur={recherche}
            onChange={setRecherche}
            label="Rechercher une transaction par porteur, référence ou UID de carte"
            placeholder="Porteur, référence ou UID…"
          />

          <Liste
            aria-label="Filtrer par type d’opération"
            value={type}
            onChange={(e) => setType(e.target.value as TypeTransaction | 'tous')}
          >
            <option value="tous">Tous les types</option>
            {(Object.keys(LIBELLES_TYPE) as TypeTransaction[]).map((cle) => (
              <option key={cle} value={cle}>
                {LIBELLES_TYPE[cle]}
              </option>
            ))}
          </Liste>

          <Liste
            aria-label="Filtrer par point de vente"
            value={pointVente}
            onChange={(e) => setPointVente(e.target.value as PointVente | 'tous')}
          >
            <option value="tous">Tous les points de vente</option>
            {(Object.keys(POINTS_VENTE) as PointVente[]).map((cle) => (
              <option key={cle} value={cle}>
                {POINTS_VENTE[cle]}
              </option>
            ))}
          </Liste>

          <Liste
            aria-label="Filtrer par statut"
            value={statut}
            onChange={(e) => setStatut(e.target.value as StatutTransaction | 'tous')}
          >
            <option value="tous">Tous les statuts</option>
            {(Object.keys(LIBELLES_STATUT) as StatutTransaction[]).map((cle) => (
              <option key={cle} value={cle}>
                {LIBELLES_STATUT[cle]}
              </option>
            ))}
          </Liste>

          <Liste
            aria-label="Filtrer par période"
            value={periode}
            onChange={(e) => setPeriode(e.target.value as Periode)}
          >
            {(Object.keys(PERIODES) as Periode[]).map((cle) => (
              <option key={cle} value={cle}>
                {PERIODES[cle].libelle}
              </option>
            ))}
          </Liste>
        </div>
      </div>

      <Panneau
        titre="Tendance des encaissements"
        soustitre="Paiements validés sur les 14 derniers jours — historique complet"
      >
        <AireMonetique donnees={tendance} />
      </Panneau>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panneau
          titre="Principaux consommateurs"
          soustitre="Cumul des paiements validés, historique complet"
        >
          {consommateurs.length === 0 ? (
            <EtatVide
              titre="Aucune dépense enregistrée"
              message="Aucun paiement validé n’a encore été imputé à un porteur."
              icone={<Wallet className="size-6" aria-hidden="true" />}
            />
          ) : (
            <ol className="flex flex-col gap-4">
              {consommateurs.map((depense) => (
                <li key={depense.employe.id} className="flex items-center gap-3">
                  <Avatar
                    initiales={initiales(depense.employe.prenom, depense.employe.nom)}
                    taille="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="truncate text-sm font-medium text-text">
                        {depense.employe.prenom} {depense.employe.nom}
                      </p>
                      <p className="shrink-0 text-sm font-medium tabular text-text">
                        {formaterMontant(depense.total)}
                      </p>
                    </div>
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="truncate text-xs text-text-dim">
                        {depense.employe.service}
                      </p>
                      <p className="shrink-0 text-xs tabular text-text-dim">
                        {depense.operations} opérations
                      </p>
                    </div>
                    <div
                      aria-hidden="true"
                      className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3"
                    >
                      <div
                        className="h-full rounded-full bg-accent transition-all duration-300"
                        style={{
                          width: `${
                            maxDepense > 0 ? (depense.total / maxDepense) * 100 : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Panneau>

        <Panneau
          titre="Répartition par point de vente"
          soustitre="Sur la période et les filtres sélectionnés — montants validés"
        >
          {indicateurs.operations === 0 ? (
            <EtatVide
              titre="Aucune opération"
              message="Aucune transaction ne correspond aux filtres sélectionnés."
              icone={<Store className="size-6" aria-hidden="true" />}
            />
          ) : (
            <ul className="flex flex-col gap-4">
              {repartition.map((ligne) => (
                <li key={ligne.cle}>
                  <div className="flex items-baseline justify-between gap-3">
                    <p className="truncate text-sm font-medium text-text">
                      {ligne.libelle}
                    </p>
                    <p className="shrink-0 text-sm font-medium tabular text-text">
                      {formaterMontant(ligne.montant)}
                    </p>
                  </div>
                  <p className="text-xs tabular text-text-dim">
                    {ligne.operations} opérations
                  </p>
                  <div
                    aria-hidden="true"
                    className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-3"
                  >
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-300"
                      style={{
                        width: `${
                          maxPointVente > 0 ? (ligne.montant / maxPointVente) * 100 : 0
                        }%`,
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panneau>
      </div>

      <Panneau
        titre="Journal des opérations"
        soustitre={`${indicateurs.operations} opérations — ${PERIODES[periode].libelle.toLowerCase()}`}
        sansPadding
      >
        <Tableau
          colonnes={colonnes}
          lignes={filtrees}
          cleLigne={(t) => t.id}
          onLigneClick={setSelection}
          legende="Journal des opérations du porte-monnaie électronique : horodatage, référence, porteur, type, montant, statut et score d’anomalie."
          videTitre="Aucune opération"
          videMessage="Aucune transaction ne correspond aux filtres sélectionnés. Élargissez la période ou effacez la recherche."
          parPage={20}
          triInitial={{ cle: 'horodatage', sens: 'desc' }}
        />
      </Panneau>

      {selection && (
        <Tiroir
          ouvert
          onFermer={() => setSelection(null)}
          titre={`Opération ${selection.reference}`}
          soustitre={`${LIBELLES_TYPE[selection.type]} — ${formaterDateHeure(
            selection.horodatage,
          )}`}
        >
          <div className="flex flex-col gap-5">
            <section>
              <h3 className="mb-1 text-sm font-semibold text-text">
                Détail de la transaction
              </h3>
              <dl>
                <LigneDefinition libelle="Référence">
                  <Mono>{selection.reference}</Mono>
                </LigneDefinition>
                <LigneDefinition libelle="Horodatage">
                  <span className="tabular">
                    {formaterDateHeure(selection.horodatage)}
                  </span>
                </LigneDefinition>
                <LigneDefinition libelle="Type">
                  <Etiquette ton={selection.type === 'RECHARGE' ? 'info' : 'neutre'}>
                    {LIBELLES_TYPE[selection.type]}
                  </Etiquette>
                </LigneDefinition>
                <LigneDefinition libelle="Libellé">{selection.libelle}</LigneDefinition>
                <LigneDefinition libelle="Montant">
                  <span
                    className={cx(
                      'tabular',
                      estCredit(selection.type) ? 'text-success' : 'text-text',
                    )}
                  >
                    {estCredit(selection.type) ? '+' : '−'}{' '}
                    {formaterMontant(selection.montant)}
                  </span>
                </LigneDefinition>
                <LigneDefinition libelle="Solde après opération">
                  <span className="tabular">{formaterMontant(selection.soldeApres)}</span>
                </LigneDefinition>
                <LigneDefinition libelle="Point de vente">
                  {POINTS_VENTE[selection.pointVente]}
                </LigneDefinition>
                <LigneDefinition libelle="Terminal">
                  <Mono>{selection.terminalId}</Mono>
                </LigneDefinition>
                <LigneDefinition libelle="Statut">
                  <Etiquette ton={TONS_STATUT[selection.statut]} pastille>
                    {LIBELLES_STATUT[selection.statut]}
                  </Etiquette>
                </LigneDefinition>
                {selection.motifRefus && (
                  <LigneDefinition libelle="Motif du refus">
                    <span className="text-danger">
                      {MOTIFS_REFUS_TRANSACTION[selection.motifRefus]}
                    </span>
                  </LigneDefinition>
                )}
                <LigneDefinition libelle="Score d’anomalie IA">
                  {selection.scoreIA > 0 ? (
                    <JaugeScore score={selection.scoreIA} />
                  ) : (
                    <span className="text-text-dim">Non évalué</span>
                  )}
                </LigneDefinition>
              </dl>
            </section>

            <section>
              <h3 className="mb-2 text-sm font-semibold text-text">Porteur</h3>
              {porteur ? (
                <div className="flex items-center gap-3 rounded-lg border border-border bg-surface-2 p-3">
                  <Avatar initiales={initiales(porteur.prenom, porteur.nom)} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-text">
                      {porteur.prenom} {porteur.nom}
                    </p>
                    <p className="truncate text-xs text-text-dim">
                      <Mono>{porteur.matricule}</Mono> · {porteur.poste} ·{' '}
                      {porteur.service}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-sm text-text-dim">
                  Porteur introuvable dans le référentiel des employés.
                </p>
              )}
            </section>

            <section>
              <h3 className="mb-1 text-sm font-semibold text-text">Carte utilisée</h3>
              {carte ? (
                <dl>
                  <LigneDefinition libelle="UID">
                    <Mono titre={carte.uid}>{carte.uid}</Mono>
                  </LigneDefinition>
                  <LigneDefinition libelle="Statut de la carte">
                    <Etiquette
                      ton={carte.statut === 'ACTIVE' ? 'succes' : 'danger'}
                      pastille
                    >
                      {carte.statut}
                    </Etiquette>
                  </LigneDefinition>
                  <LigneDefinition libelle="Solde actuel">
                    <span className="tabular">{formaterMontant(carte.solde)}</span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Plafond journalier">
                    <span className="tabular">
                      {formaterMontant(carte.plafondJournalier)}
                    </span>
                  </LigneDefinition>
                  <LigneDefinition libelle="Niveau d’habilitation">
                    N{carte.niveauHabilitation}
                  </LigneDefinition>
                </dl>
              ) : (
                <p className="text-sm text-text-dim">
                  Carte <Mono>{selection.carteUid}</Mono> absente du référentiel.
                </p>
              )}
            </section>

            {alerteLiee && (
              <section className="rounded-card border border-ai/30 bg-ai-soft p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
                  <Sparkles className="size-4 shrink-0 text-ai" aria-hidden="true" />
                  Alerte IA liée à cette opération
                </h3>
                <p className="mt-1.5 text-sm leading-relaxed text-text-muted">
                  {alerteLiee.message}
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Etiquette ton="ia" pastille>
                    {TYPES_ALERTE[alerteLiee.type].libelle}
                  </Etiquette>
                  <Etiquette ton={TONS_GRAVITE[alerteLiee.gravite]}>
                    Gravité {LIBELLES_GRAVITE[alerteLiee.gravite]}
                  </Etiquette>
                  <JaugeScore score={alerteLiee.score} />
                </div>

                {alerteLiee.facteurs.length > 0 && (
                  <ul className="mt-3 flex flex-col gap-1.5">
                    {alerteLiee.facteurs.map((facteur) => (
                      <li
                        key={facteur}
                        className="flex gap-2 text-xs leading-relaxed text-text-muted"
                      >
                        <span
                          aria-hidden="true"
                          className="mt-1.5 size-1 shrink-0 rounded-full bg-ai"
                        />
                        {facteur}
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}
          </div>
        </Tiroir>
      )}
    </div>
  );
}
