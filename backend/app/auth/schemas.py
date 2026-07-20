from pydantic import BaseModel


class LoginRequest(BaseModel):
    matricule: str
    mot_de_passe: str


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class EmployeConnecte(BaseModel):
    id_employe: int
    matricule: str
    nom: str
    prenom: str
    role: str


class TerminalAuthentifie(BaseModel):
    """Terminal reconnu par le serveur, avec ce qu'il a le droit de faire.

    `type_terminal` et `id_zone` viennent de la base, pas de la requête :
    c'est ce qui empêche un appelant de se déclarer ailleurs ou autre
    chose que ce qu'il est.
    """

    id_terminal: str
    type_terminal: str
    #: `None` pour un terminal mobile (HCE superviseur), qui n'est rattaché
    #: à aucune zone fixe et doit donc préciser la sienne à chaque appel.
    id_zone: int | None
