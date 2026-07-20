"""Carte RFID/NFC virtuelle (Digital Twin). Duplique volontairement le
défi-réponse HMAC de backend/securite/anti_clonage.py plutôt que de
l'importer : une vraie carte n'exécute pas le code du serveur, elle
n'a que sa clé diversifiée gravée à la personnalisation.

deriver_cle_carte() avec la clé maître n'est utilisé ici QUE pour
simuler cette personnalisation (une fois, hors ligne) — une vraie
carte ne calcule jamais ça elle-même, elle reçoit la clé déjà
dérivée. Raccourci de simulateur, pas un modèle de sécurité réel."""

import hashlib
import hmac


def deriver_cle_carte(cle_maitre: bytes, uid: str) -> bytes:
    """Simule la personnalisation d'usine : dérive et 'grave' la clé
    diversifiée. Hors ligne, une seule fois par carte dans la réalité."""
    return hmac.new(cle_maitre, uid.encode(), hashlib.sha256).digest()


class CarteVirtuelle:
    def __init__(self, uid: str, cle_carte: bytes):
        self.uid = uid
        self._cle_carte = cle_carte  # ce qu'une vraie puce garde secret, jamais exporté

    @classmethod
    def personnaliser(cls, uid: str, cle_maitre: bytes) -> "CarteVirtuelle":
        return cls(uid, deriver_cle_carte(cle_maitre, uid))

    def repondre_defi(self, defi: bytes) -> bytes:
        """Ce que fait une vraie puce sur réception d'un défi NFC/RFID."""
        return hmac.new(self._cle_carte, defi, hashlib.sha256).digest()
