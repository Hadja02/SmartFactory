from decimal import Decimal

from psycopg2.errors import RaiseException, UniqueViolation
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.exc import DBAPIError
from sqlalchemy.orm import Session

from app.acces.service import verifier_reponse_defi
from app.audit.service import inserer_entree_audit
from app.auth.dependencies import (
    exiger_role,
    exiger_type_terminal,
    get_utilisateur_courant,
)
from app.auth.schemas import EmployeConnecte, TerminalAuthentifie
from app.cartes.service import get_carte_active_par_employe, get_id_carte_par_uid
from app.core.config import settings
from app.transactions.schemas import (
    HistoriqueTransactionOut,
    PaiementRequest,
    RechargementRequest,
    TransactionDetailleeOut,
    TransactionOut,
)
from app.transactions.service import (
    inserer_transaction,
    lister_transactions_carte,
    lister_transactions_globales,
)
from ia.scorer import scorer_et_alerter_paiement
from db.connection import get_db

router = APIRouter(tags=["transactions"])

# Un lecteur de porte n'encaisse pas. La table `terminal` portait déjà
# cette distinction sans que personne ne la lise.
_TERMINAUX_MONETIQUE = ("terminal_paiement", "smartphone_nfc")


def _traduire_erreur_postgres(db: Session, exc: DBAPIError) -> HTTPException:
    """Traduit une erreur du déclencheur monétique en réponse HTTP."""
    db.rollback()

    if isinstance(exc.orig, UniqueViolation):
        return HTTPException(
            status.HTTP_409_CONFLICT,
            detail="reference_idempotence déjà utilisée (retry détecté, transaction non rejouée)",
        )
    if isinstance(exc.orig, RaiseException):
        # Message levé volontairement par appliquer_transaction_sur_solde()
        # (solde insuffisant, carte inactive/expirée, employé inactif) :
        # texte métier écrit pour être lu par un humain, sûr à exposer.
        return HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc.orig).split("\n")[0])

    # Erreur Postgres imprévue : ne jamais exposer les détails internes
    # (noms de contrainte, structure de table) au client.
    return HTTPException(
        status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Erreur interne lors du traitement de la transaction",
    )


def _verifier_plafond(montant: Decimal) -> None:
    if montant > settings.montant_max:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Montant supérieur au plafond autorisé ({settings.montant_max})",
        )


@router.get("/transactions/moi", response_model=list[HistoriqueTransactionOut])
def mon_historique(
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(get_utilisateur_courant),
) -> list[HistoriqueTransactionOut]:
    carte = get_carte_active_par_employe(db, utilisateur.id_employe)
    if carte is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Aucune carte active")
    return [HistoriqueTransactionOut(**t) for t in lister_transactions_carte(db, carte["id_carte"])]


@router.get("/transactions", response_model=list[TransactionDetailleeOut])
def lister(
    db: Session = Depends(get_db),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> list[TransactionDetailleeOut]:
    """Vue encadrement : mouvements de toute la monétique interne, avec
    le porteur. Même trou que /presence — aucune route n'exposait le
    suivi d'ensemble, le tableau de bord n'avait que /transactions/moi
    (soi-même) à interroger."""
    return [TransactionDetailleeOut(**t) for t in lister_transactions_globales(db)]


@router.post("/transactions", response_model=TransactionOut)
def payer(
    requete: PaiementRequest,
    db: Session = Depends(get_db),
    terminal: TerminalAuthentifie = Depends(exiger_type_terminal(*_TERMINAUX_MONETIQUE)),
) -> TransactionOut:
    """Débite une carte présentée à un terminal de paiement.

    Exige la même preuve cryptographique que le badgeage. Sans elle, une
    carte dont on avait seulement copié l'UID était refusée à la porte
    mais acceptée à la caisse : l'actif le mieux protégé était le moins
    précieux des deux.
    """
    _verifier_plafond(requete.montant)

    if not settings.anti_clonage_cle_maitre_hex:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Anti-clonage non configuré (cle_maitre absente)",
        )

    cle_maitre = bytes.fromhex(settings.anti_clonage_cle_maitre_hex)
    if not verifier_reponse_defi(
        cle_maitre, terminal.id_terminal, requete.uid_carte, bytes.fromhex(requete.reponse_defi)
    ):
        raise HTTPException(
            status.HTTP_401_UNAUTHORIZED,
            detail="Carte non authentifiée (défi anti-clonage invalide, expiré, ou absent)",
        )

    id_carte = get_id_carte_par_uid(db, requete.uid_carte)
    if id_carte is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Carte inconnue")

    try:
        resultat = inserer_transaction(
            db, id_carte, "paiement", requete.montant,
            terminal.id_terminal, requete.reference_idempotence,
        )
    except DBAPIError as exc:
        raise _traduire_erreur_postgres(db, exc)

    db.commit()

    # Best-effort : le scoring est une couche de surveillance, jamais une
    # condition du paiement. Un modèle absent ou une erreur de scoring ne
    # doit jamais faire échouer une transaction déjà validée par Postgres.
    try:
        scorer_et_alerter_paiement(db, resultat["id_transaction"])
        db.commit()
    except Exception:
        db.rollback()

    return TransactionOut(**resultat)


@router.post("/transactions/rechargement", response_model=TransactionOut)
def recharger(
    requete: RechargementRequest,
    db: Session = Depends(get_db),
    terminal: TerminalAuthentifie = Depends(exiger_type_terminal(*_TERMINAUX_MONETIQUE)),
    utilisateur: EmployeConnecte = Depends(exiger_role("superviseur", "admin_securite")),
) -> TransactionOut:
    """Crédite une carte — rechargement au guichet ou remboursement.

    Route distincte du paiement, et volontairement plus exigeante : le
    crédit était auparavant un simple `type_transaction` dans le même
    corps de requête, si bien qu'une clé de terminal — celle d'un lecteur
    de porte, au demeurant — suffisait à créditer n'importe quelle carte
    d'un montant arbitraire. Il faut désormais *et* un terminal reconnu
    *et* un compte d'encadrement, et l'opération laisse une trace nominative
    dans le journal d'audit.
    """
    _verifier_plafond(requete.montant)

    id_carte = get_id_carte_par_uid(db, requete.uid_carte)
    if id_carte is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Carte inconnue")

    try:
        resultat = inserer_transaction(
            db, id_carte, requete.type_transaction, requete.montant,
            terminal.id_terminal, requete.reference_idempotence,
        )
    except DBAPIError as exc:
        raise _traduire_erreur_postgres(db, exc)

    inserer_entree_audit(
        db,
        id_acteur=utilisateur.id_employe,
        type_acteur=utilisateur.role,
        action="credit_carte",
        cible_table="transaction",
        id_cible=resultat["id_transaction"],
        donnees_apres={
            "id_carte": id_carte,
            "type": requete.type_transaction,
            "montant": str(requete.montant),
            "motif": requete.motif,
            "terminal": terminal.id_terminal,
        },
    )
    db.commit()

    return TransactionOut(**resultat)
