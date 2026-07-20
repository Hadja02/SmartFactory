"""Limitation de débit en mémoire du process.

Aucune limite n'existait : le verrouillage de compte après cinq échecs
protégeait bien le mot de passe, mais se retournait en arme — cinq
requêtes suffisaient à verrouiller n'importe quel employé. Compter par
adresse IP *avant* d'atteindre la logique de verrouillage rend cette
attaque nettement plus coûteuse, et borne au passage le coût CPU de
bcrypt qu'un attaquant peut nous imposer.

Fenêtre glissante, pas seau à jetons : le calcul reste lisible et la
limite s'exprime dans les termes de l'énoncé (« N requêtes par minute »).

ponytail: mémoire du process, donc non partagé entre instances — même
compromis assumé que le magasin de défis (cf. acces/service.py). Sur un
déploiement multi-instance, passer à Redis ; l'interface `autorise()` ne
change pas.
"""

from collections import deque
from time import monotonic


class LimiteurDebit:
    """Compte les événements par clé sur une fenêtre glissante."""

    def __init__(self, maximum: int, fenetre_secondes: float, cles_max: int = 10_000) -> None:
        self._maximum = maximum
        self._fenetre = fenetre_secondes
        # Sans plafond, une attaque qui fait varier la clé (une IP par
        # requête) ferait enfler le dictionnaire indéfiniment : la
        # protection deviendrait elle-même le déni de service.
        self._cles_max = cles_max
        self._evenements: dict[str, deque[float]] = {}

    def _purger(self, horodatages: deque[float], maintenant: float) -> None:
        while horodatages and horodatages[0] <= maintenant - self._fenetre:
            horodatages.popleft()

    def autorise(self, cle: str) -> bool:
        """Enregistre une tentative et dit si elle passe sous la limite."""
        maintenant = monotonic()
        horodatages = self._evenements.get(cle)

        if horodatages is None:
            if len(self._evenements) >= self._cles_max:
                self._faire_de_la_place(maintenant)
            horodatages = self._evenements.setdefault(cle, deque())

        self._purger(horodatages, maintenant)

        if len(horodatages) >= self._maximum:
            return False

        horodatages.append(maintenant)
        return True

    def _faire_de_la_place(self, maintenant: float) -> None:
        """Ramène le nombre de clés sous le plafond.

        On collecte d'abord les clés sorties de la fenêtre. Si cela ne
        suffit pas — un flot soutenu depuis des clés toutes différentes —
        on évince les moins récemment actives.

        Évincer plutôt que refuser est délibéré : refuser d'enregistrer
        une clé inconnue laisserait un attaquant saturer la table pour
        que plus personne ne soit compté, ce qui reviendrait à désactiver
        la limitation. Une clé évincée repart au pire avec un quota
        neuf ; la mémoire, elle, reste bornée.
        """
        self._collecter(maintenant)
        if len(self._evenements) < self._cles_max:
            return

        surplus = len(self._evenements) - self._cles_max + 1
        par_anciennete = sorted(
            self._evenements.items(),
            key=lambda paire: paire[1][-1] if paire[1] else 0.0,
        )
        for cle, _ in par_anciennete[:surplus]:
            del self._evenements[cle]

    def _collecter(self, maintenant: float) -> None:
        """Retire les clés dont toutes les tentatives sont sorties de la fenêtre."""
        vides = []
        for cle, horodatages in self._evenements.items():
            self._purger(horodatages, maintenant)
            if not horodatages:
                vides.append(cle)
        for cle in vides:
            del self._evenements[cle]

    def reinitialiser(self) -> None:
        """Vide le compteur — réservé aux tests."""
        self._evenements.clear()
