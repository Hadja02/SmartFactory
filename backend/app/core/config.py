"""Configuration de l'API — lue depuis l'environnement (.env en dev)."""

from decimal import Decimal

from pydantic import field_validator
from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    secret_key: str
    jwt_algorithme: str = "HS256"
    jwt_duree_minutes: int = 60
    verrouillage_max_tentatives: int = 5
    verrouillage_duree_minutes: int = 15

    # « production » referme deux portes ouvertes par défaut : la
    # documentation interactive, qui cartographie l'API à qui la demande,
    # et l'autorisation d'origines larges pour le navigateur.
    environnement: str = "developpement"

    # Origines autorisées par le navigateur, séparées par des virgules.
    # Sans en-têtes CORS, aucun front servi depuis un autre port ne peut
    # appeler l'API — le proxy de développement du front n'est qu'un
    # contournement, pas une réponse.
    cors_origines: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Limitation de débit (fenêtre d'une minute). Le verrouillage de
    # compte ne protège que le mot de passe ; ces bornes protègent le
    # service lui-même, et empêchent de verrouiller autrui à volonté.
    limite_login_par_minute: int = 10
    limite_defi_par_minute: int = 60

    # Plafond d'un mouvement unitaire. NUMERIC(10,2) accepte jusqu'à
    # 99 999 999,99 : sans borne applicative, une faute de frappe passe.
    montant_max: Decimal = Decimal("1000000")

    # Plafond du magasin de défis en attente, pour qu'un flot de demandes
    # ne fasse pas enfler la mémoire du process indéfiniment.
    defis_max_en_attente: int = 10_000
    # Clés PKI d'ancrage d'audit (générées par securite/provisionner_cles.py).
    # Chemins relatifs à backend/. La privée est chiffrée au repos.
    pki_cle_privee_path: str = "securite/artifacts/audit_prive.pem.enc"
    pki_cle_publique_path: str = "securite/artifacts/audit_public.pem"
    pki_passphrase: str = ""
    # Clé maître anti-clonage (hex, 32 octets) : dérive la clé diversifiée
    # par carte à la volée (HMAC(cle_maitre, uid)), jamais stockée par
    # carte — cf. securite/anti_clonage.py. En vrai déploiement : HSM/SAM
    # côté terminal, jamais en config applicative brute.
    anti_clonage_cle_maitre_hex: str = ""

    # extra="ignore" : .env contient aussi DATABASE_URL (lu séparément par
    # db/connection.py via os.environ), qui n'est pas un champ de Settings.
    model_config = {"env_file": ".env", "extra": "ignore"}

    @field_validator("secret_key")
    @classmethod
    def _cle_assez_longue(cls, v: str) -> str:
        # RFC 7518 §3.2 : minimum 256 bits (32 octets) pour HS256, sinon
        # la clé est forgeable par force brute plus vite que le HMAC lui-même.
        if len(v.encode()) < 32:
            raise ValueError("SECRET_KEY doit faire au moins 32 octets (256 bits) pour HS256")
        return v

    @property
    def en_production(self) -> bool:
        return self.environnement.lower() == "production"

    @property
    def origines_autorisees(self) -> list[str]:
        return [o.strip() for o in self.cors_origines.split(",") if o.strip()]


settings = Settings()
