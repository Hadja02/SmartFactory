export {
  ErreurApi,
  ErreurReseau,
  definirJeton,
  messageErreur,
  surJetonRejete,
} from './client';
export {
  acces,
  alertes,
  audit,
  auth,
  cartes,
  droits,
  presence,
  sante,
  transactions,
  zones,
} from './endpoints';
export {
  LECTEURS_API,
  TERMINAUX_API,
  TERMINAUX_MONETIQUE,
  versAlerte,
  versEntreeAudit,
  versNiveauSecurite,
  versPresence,
  versRole,
  versScoreCentieme,
  versStatutCarte,
  versTransaction,
  type TerminalConnu,
} from './adapters';
export type { IdentiteTerminal } from './client';
export type * from './types';
