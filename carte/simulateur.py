#!/usr/bin/env python3
"""Simulateur Digital Twin de carte RFID/NFC : appelle l'API comme le
ferait un vrai lecteur/terminal physique. La couche carte+terminaux
(1-2 de l'architecture) est simulée puisqu'aucun matériel réel n'est
requis pour ce projet — voir docs/Smart_Factory_Conception.docx.

Chaque opération sur carte fait le vrai défi-réponse anti-clonage :
POST /acces/defi, la carte virtuelle répond localement
(carte_virtuelle.py), la réponse part avec l'opération. `cloner` simule
une carte clonée (UID copié, clé maître inconnue) pour démontrer le
rejet — sur le badgeage comme sur le paiement.

Le terminal s'authentifie par des en-têtes (`X-Terminal-Id`,
`X-Terminal-Cle`) et non plus par des champs du corps JSON : un secret
glissé dans la charge utile finit dans le moindre journal de requêtes.
La zone n'est plus transmise non plus — le serveur la lit sur
l'inscription du lecteur.

Usage :
    export CLE_MAITRE=<hex 32 octets, même valeur que ANTI_CLONAGE_CLE_MAITRE_HEX côté API>
    python simulateur.py badger --uid 04A1B2C3D4 --terminal RFID-ATELIER-01 --cle TerminalSecret123!
    python simulateur.py pointer --uid 04A1B2C3D4 --terminal RFID-ATELIER-01 --cle TerminalSecret123!
    python simulateur.py payer --uid 04A1B2C3D4 --montant 500 --terminal TPE-CANTINE-01 --cle TerminalSecret123!
    python simulateur.py cloner --uid 04A1B2C3D4 --terminal RFID-ATELIER-01 --cle TerminalSecret123!
    python simulateur.py recharger --uid 04A1B2C3D4 --montant 5000 --terminal TPE-CANTINE-01 \
        --cle TerminalSecret123! --matricule EMP003 --mot-de-passe ChangeMoi123!

API_URL (env, défaut http://localhost:8000) pointe vers l'API réelle.
"""

import argparse
import os
import uuid

import httpx

from carte_virtuelle import CarteVirtuelle

API_URL = os.environ.get("API_URL", "http://localhost:8000")


def _entetes_terminal(terminal_id: str, cle_api: str) -> dict[str, str]:
    return {"X-Terminal-Id": terminal_id, "X-Terminal-Cle": cle_api}


def _obtenir_carte(uid: str, cle_maitre_hex: str | None) -> CarteVirtuelle:
    """cle_maitre_hex=None simule un clone : UID copié, mais la clé
    maître réelle est inconnue -> clé diversifiée aléatoire, la
    réponse au défi sera fausse."""
    cle_maitre = bytes.fromhex(cle_maitre_hex) if cle_maitre_hex else os.urandom(32)
    return CarteVirtuelle.personnaliser(uid, cle_maitre)


def _preuve(uid_carte: str, entetes: dict[str, str], cle_maitre_hex: str | None) -> str:
    """Demande un défi et calcule la réponse de la carte.

    Le défi est lié au couple terminal/carte : un défi obtenu par un
    autre lecteur ne vaut rien ici.
    """
    carte = _obtenir_carte(uid_carte, cle_maitre_hex)
    reponse_defi = httpx.post(
        f"{API_URL}/acces/defi", json={"uid_carte": uid_carte}, headers=entetes
    )
    reponse_defi.raise_for_status()
    defi_hex = reponse_defi.json()["defi"]
    return carte.repondre_defi(bytes.fromhex(defi_hex)).hex()


def badger(
    uid_carte: str, terminal_id: str, cle_api: str, sens: str, cle_maitre_hex: str | None
) -> tuple[int, dict]:
    entetes = _entetes_terminal(terminal_id, cle_api)
    r = httpx.post(
        f"{API_URL}/acces",
        json={
            "uid_carte": uid_carte,
            "sens": sens,
            "reponse_defi": _preuve(uid_carte, entetes, cle_maitre_hex),
        },
        headers=entetes,
    )
    return r.status_code, r.json()


def pointer(
    uid_carte: str, terminal_id: str, cle_api: str, cle_maitre_hex: str | None
) -> tuple[int, dict]:
    """Pointage à bascule : ouvre la journée, ou la referme."""
    entetes = _entetes_terminal(terminal_id, cle_api)
    r = httpx.post(
        f"{API_URL}/presence/badger",
        json={
            "uid_carte": uid_carte,
            "reponse_defi": _preuve(uid_carte, entetes, cle_maitre_hex),
        },
        headers=entetes,
    )
    return r.status_code, r.json()


def payer(
    uid_carte: str, montant: str, terminal_id: str, cle_api: str, cle_maitre_hex: str | None
) -> tuple[int, dict]:
    """Débit. Exige la preuve anti-clonage au même titre que le badgeage."""
    entetes = _entetes_terminal(terminal_id, cle_api)
    r = httpx.post(
        f"{API_URL}/transactions",
        json={
            "uid_carte": uid_carte,
            "montant": montant,
            "reference_idempotence": uuid.uuid4().hex,
            "reponse_defi": _preuve(uid_carte, entetes, cle_maitre_hex),
        },
        headers=entetes,
    )
    return r.status_code, r.json()


def recharger(
    uid_carte: str,
    montant: str,
    terminal_id: str,
    cle_api: str,
    matricule: str,
    mot_de_passe: str,
    type_transaction: str,
    motif: str,
) -> tuple[int, dict]:
    """Crédit. Exige *en plus* un compte d'encadrement : une clé de
    terminal seule ne crédite plus aucune carte."""
    jeton = httpx.post(
        f"{API_URL}/auth/login",
        json={"matricule": matricule, "mot_de_passe": mot_de_passe},
    )
    if jeton.status_code != 200:
        return jeton.status_code, jeton.json()

    entetes = _entetes_terminal(terminal_id, cle_api)
    entetes["Authorization"] = f"Bearer {jeton.json()['access_token']}"

    r = httpx.post(
        f"{API_URL}/transactions/rechargement",
        json={
            "uid_carte": uid_carte,
            "type_transaction": type_transaction,
            "montant": montant,
            "reference_idempotence": uuid.uuid4().hex,
            "motif": motif,
        },
        headers=entetes,
    )
    return r.status_code, r.json()


def main() -> None:
    parser = argparse.ArgumentParser(description="Simulateur Digital Twin — carte RFID/NFC")
    sous = parser.add_subparsers(dest="commande", required=True)

    def commun(p):
        p.add_argument("--uid", required=True)
        p.add_argument("--terminal", required=True)
        p.add_argument("--cle", required=True, help="clé d'API du terminal")

    for nom, aide in (
        ("badger", "Simule un badgeage"),
        ("cloner", "Simule un clone au badgeage (doit être rejeté)"),
    ):
        p = sous.add_parser(nom, help=aide)
        commun(p)
        p.add_argument("--sens", choices=["entree", "sortie"], default="entree")

    commun(sous.add_parser("pointer", help="Simule un pointage entrée/sortie"))

    for nom, aide in (
        ("payer", "Simule un paiement"),
        ("payer-clone", "Simule un paiement avec carte clonée (doit être rejeté)"),
    ):
        p = sous.add_parser(nom, help=aide)
        commun(p)
        p.add_argument("--montant", required=True, help="décimal, deux chiffres après la virgule")

    p_credit = sous.add_parser("recharger", help="Crédite une carte (compte d'encadrement requis)")
    commun(p_credit)
    p_credit.add_argument("--montant", required=True)
    p_credit.add_argument("--matricule", required=True, help="superviseur ou admin_securite")
    p_credit.add_argument("--mot-de-passe", required=True, dest="mot_de_passe")
    p_credit.add_argument("--type", default="rechargement", choices=["rechargement", "remboursement"])
    p_credit.add_argument("--motif", default="Rechargement au guichet")

    args = parser.parse_args()
    cle_maitre = os.environ.get("CLE_MAITRE")

    if args.commande in ("badger", "cloner"):
        # `cloner` n'a pas la clé maître : sa réponse au défi sera fausse.
        code, corps = badger(
            args.uid, args.terminal, args.cle, args.sens,
            cle_maitre if args.commande == "badger" else None,
        )
    elif args.commande == "pointer":
        code, corps = pointer(args.uid, args.terminal, args.cle, cle_maitre)
    elif args.commande in ("payer", "payer-clone"):
        code, corps = payer(
            args.uid, args.montant, args.terminal, args.cle,
            cle_maitre if args.commande == "payer" else None,
        )
    else:
        code, corps = recharger(
            args.uid, args.montant, args.terminal, args.cle,
            args.matricule, args.mot_de_passe, args.type, args.motif,
        )

    print(code, corps)


if __name__ == "__main__":
    main()
