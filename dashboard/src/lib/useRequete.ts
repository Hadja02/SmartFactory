/**
 * Chargement d'une ressource de l'API dans un composant.
 *
 * Trois états à tenir — en cours, échec, données — et deux pièges à
 * éviter : écrire dans un composant démonté, et laisser la réponse d'une
 * requête périmée écraser celle d'une plus récente. Le `AbortSignal` les
 * ferme tous les deux ; sans lui, changer de filtre deux fois de suite
 * peut afficher le résultat du premier filtre.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { messageErreur } from '@/lib/api';

export interface Requete<T> {
  donnees: T | null;
  chargement: boolean;
  erreur: string | null;
  /** Relance la requête, par exemple après une écriture. */
  recharger: () => void;
}

export function useRequete<T>(
  charger: (signal: AbortSignal) => Promise<T>,
  dependances: unknown[],
  /** Requête suspendue tant que ce drapeau est faux — hors session, typiquement. */
  actif = true,
): Requete<T> {
  const [donnees, setDonnees] = useState<T | null>(null);
  const [chargement, setChargement] = useState(actif);
  const [erreur, setErreur] = useState<string | null>(null);
  const [compteur, setCompteur] = useState(0);

  // La fonction de chargement est redéfinie à chaque rendu par
  // l'appelant ; la garder dans une référence évite de reboucler
  // dessus, seules les dépendances déclarées déclenchent un rechargement.
  const chargerRef = useRef(charger);
  chargerRef.current = charger;

  useEffect(() => {
    if (!actif) {
      setDonnees(null);
      setChargement(false);
      setErreur(null);
      return;
    }

    const controleur = new AbortController();
    setChargement(true);
    setErreur(null);

    chargerRef
      .current(controleur.signal)
      .then((resultat) => {
        if (controleur.signal.aborted) return;
        setDonnees(resultat);
        setChargement(false);
      })
      .catch((cause: unknown) => {
        if (controleur.signal.aborted) return;
        setErreur(messageErreur(cause));
        setChargement(false);
      });

    return () => controleur.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actif, compteur, ...dependances]);

  const recharger = useCallback(() => setCompteur((n) => n + 1), []);

  return { donnees, chargement, erreur, recharger };
}
