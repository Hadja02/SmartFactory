/**
 * Arborescence de navigation et droits associés.
 *
 * Chaque destination déclare les rôles autorisés : la barre latérale et le
 * garde de route lisent la même source, ce qui évite qu'un menu affiche un
 * écran auquel l'utilisateur n'a en réalité pas accès.
 */

import type { Role } from '@/types';
import { ROLES } from '@/types';

export interface Destination {
  chemin: string;
  libelle: string;
  icone: string;
  roles: Role[];
  /** Description lue par les lecteurs d'écran et affichée en info-bulle. */
  description: string;
}

export interface GroupeNavigation {
  titre: string;
  destinations: Destination[];
}

const TOUS: Role[] = [ROLES.EMPLOYE, ROLES.SUPERVISEUR, ROLES.ADMIN_SECURITE];
const ENCADREMENT: Role[] = [ROLES.SUPERVISEUR, ROLES.ADMIN_SECURITE];
const SECURITE: Role[] = [ROLES.ADMIN_SECURITE];

export const navigation: GroupeNavigation[] = [
  {
    titre: 'Pilotage',
    destinations: [
      {
        chemin: '/',
        libelle: 'Tableau de bord',
        icone: 'LayoutDashboard',
        roles: TOUS,
        description: 'Vue d’ensemble de l’activité du site',
      },
      {
        chemin: '/mon-espace',
        libelle: 'Mon espace',
        icone: 'IdCard',
        roles: TOUS,
        description: 'Ma carte, mon solde et mes pointages',
      },
    ],
  },
  {
    titre: 'Contrôle d’accès',
    destinations: [
      {
        chemin: '/acces',
        libelle: 'Journal d’accès',
        icone: 'DoorOpen',
        roles: ENCADREMENT,
        description: 'Flux des badgeages en temps réel',
      },
      {
        chemin: '/zones',
        libelle: 'Zones',
        icone: 'Map',
        roles: ENCADREMENT,
        description: 'Zones, niveaux de sécurité et matrice des droits',
      },
      {
        chemin: '/presence',
        libelle: 'Présence',
        icone: 'CalendarClock',
        roles: ENCADREMENT,
        description: 'Pointages, heures travaillées et retards',
      },
    ],
  },
  {
    titre: 'Personnel',
    destinations: [
      {
        chemin: '/employes',
        libelle: 'Employés',
        icone: 'Users',
        roles: ENCADREMENT,
        description: 'Fiches du personnel et habilitations',
      },
      {
        chemin: '/cartes',
        libelle: 'Cartes',
        icone: 'CreditCard',
        roles: ENCADREMENT,
        description: 'Émission, suspension et révocation des cartes',
      },
    ],
  },
  {
    titre: 'Monétique',
    destinations: [
      {
        chemin: '/transactions',
        libelle: 'Transactions',
        icone: 'Receipt',
        roles: ENCADREMENT,
        description: 'Paiements internes et rechargements',
      },
    ],
  },
  {
    titre: 'Cybersécurité',
    destinations: [
      {
        chemin: '/alertes',
        libelle: 'Alertes IA',
        icone: 'ShieldAlert',
        roles: ENCADREMENT,
        description: 'File de traitement des anomalies détectées',
      },
      {
        chemin: '/audit',
        libelle: 'Journal d’audit',
        icone: 'FileLock2',
        roles: SECURITE,
        description: 'Piste d’audit scellée par HMAC-SHA256',
      },
      {
        chemin: '/securite',
        libelle: 'Paramètres',
        icone: 'KeyRound',
        roles: SECURITE,
        description: 'PKI, chiffrement et seuils du moteur IA',
      },
    ],
  },
  {
    titre: 'Outils',
    destinations: [
      {
        chemin: '/terminal',
        libelle: 'Simulateur terminal',
        icone: 'ScanLine',
        roles: TOUS,
        description: 'Rejouer un badgeage ou un paiement de bout en bout',
      },
    ],
  },
];

/** Aplatit l'arborescence pour les gardes de route. */
export const destinations: Destination[] = navigation.flatMap((g) => g.destinations);

export function accesAutorise(chemin: string, role: Role): boolean {
  const destination = destinations.find((d) => d.chemin === chemin);
  return destination ? destination.roles.includes(role) : false;
}
