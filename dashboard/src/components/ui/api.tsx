/**
 * Éléments d'interface propres au branchement sur l'API.
 *
 * Le serveur ne couvre qu'une partie des écrans : révocation de carte,
 * badgeage, monétique, alertes, audit, présence. Le reste — zones,
 * fiches du personnel, moteur de détection — reste simulé localement.
 * Laisser les deux se ressembler serait trompeur : ces composants
 * marquent l'origine de ce qui est affiché, et rendent lisibles les
 * refus du serveur au lieu de les avaler.
 */

import type { ReactNode } from 'react';
import { Etiquette, EtatVide, Squelette } from './display';
import { Bouton } from './primitives';

/* ------------------------------------------------------------------ */
/* Origine de la donnée                                                 */
/* ------------------------------------------------------------------ */

/**
 * Dit d'où vient ce que l'écran montre. Sans ce repère, rien ne
 * distingue une révocation réellement enregistrée en base d'une
 * révocation jouée dans le navigateur.
 */
export function SourceDonnees({ distante, detail }: { distante: boolean; detail?: string }) {
  return (
    <Etiquette ton={distante ? 'succes' : 'neutre'} pastille>
      {distante ? 'API' : 'Simulation locale'}
      {detail && <span className="font-normal opacity-80">· {detail}</span>}
    </Etiquette>
  );
}

/* ------------------------------------------------------------------ */
/* Enveloppe de requête                                                 */
/* ------------------------------------------------------------------ */

interface ProprietesEtatRequete {
  chargement: boolean;
  erreur: string | null;
  /** Vrai quand la requête a abouti mais n'a rien rapporté. */
  vide?: boolean;
  titreVide?: string;
  messageVide?: string;
  onReessayer?: () => void;
  /** Hauteur du squelette pendant le chargement. */
  hauteurSquelette?: string;
  children: ReactNode;
}

/**
 * Rend les trois issues d'une requête. L'échec propose de réessayer :
 * une API momentanément éteinte est le cas courant en développement, et
 * recharger la page entière pour cela serait disproportionné.
 */
export function EtatRequete({
  chargement,
  erreur,
  vide,
  titreVide = 'Aucune donnée',
  messageVide = 'Le serveur n’a rien renvoyé pour cette vue.',
  onReessayer,
  hauteurSquelette = 'h-40',
  children,
}: ProprietesEtatRequete) {
  if (chargement) {
    return <Squelette className={hauteurSquelette} />;
  }

  if (erreur) {
    return (
      <EtatVide
        titre="Requête refusée"
        message={erreur}
        action={
          onReessayer && (
            <Bouton taille="sm" onClick={onReessayer}>
              Réessayer
            </Bouton>
          )
        }
      />
    );
  }

  if (vide) {
    return <EtatVide titre={titreVide} message={messageVide} />;
  }

  return <>{children}</>;
}
