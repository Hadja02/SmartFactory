# Smart Factory — Console de supervision

Front-end de la plateforme **Smart Factory** : carte employé intelligente (RFID/NFC),
monétique interne, détection de fraude par intelligence artificielle et cybersécurité
en zone industrielle.

> Programme M1-SSI — Projet personnel · ESP-UCAD · Année universitaire 2025–2026
> Implémentation du document de conception « Smart_Factory_Conception ».

---

## Démarrage

```bash
npm install
npm run dev      # http://localhost:5173
```

Autres commandes :

```bash
npm run build    # build de production (typecheck + bundle)
npm run preview  # sert le build de production
npm run lint     # Oxlint
```

L'interface fonctionne seule, sur son jeu de données local. Elle sait en outre
parler à l'API FastAPI du dépôt (`../backend`) : voir **[Branchement sur l'API](#branchement-sur-lapi)**.

### Deux façons d'entrer

| Entrée | Ce qu'elle ouvre |
|---|---|
| **Matricule + mot de passe** | Authentification réelle contre `POST /auth/login`. Les écrans branchés sur le serveur s'activent. Comptes du jeu de développement : `EMP001` (employé), `EMP002` (superviseur), `EMP003` (administrateur sécurité), mot de passe `ChangeMoi123!` |
| **Les trois profils de démonstration** | Maquette seule, sans authentification ni appel réseau. Les écrans distants restent inactifs |

Le rôle décide de ce qui est visible, dans les deux cas :

| Rôle | Ce qu'il voit |
|---|---|
| **Administrateur sécurité** | Tout, dont le journal d'audit et les paramètres de sécurité |
| **Superviseur** | Accès, présence, personnel, cartes, monétique, alertes |
| **Employé** | Son espace personnel et le simulateur |

---

## Branchement sur l'API

Démarrer le backend (voir le README du dépôt), puis le front. L'API envoie
désormais ses en-têtes CORS et accepte `http://localhost:5173` : le proxy de
développement (`/api/*` → port 8000) reste en place par commodité, mais un appel
direct fonctionne aussi. Les deux cibles se règlent dans
[`.env.example`](.env.example).

Les routes sont consommées là où elles ont un sens :

| Route | Écran |
|---|---|
| `GET /sante` | Témoin de disponibilité en barre supérieure, sondé toutes les 30 s |
| `POST /auth/login` | `Connexion` — JWT d'une heure, session fermée à l'échéance |
| `GET /cartes/moi` · `/transactions/moi` · `/presence/moi` | `Mon espace` — solde et historiques, en lecture seule |
| `POST /acces/defi` · `POST /acces` · `POST /presence/badger` | `Simulateur terminal`, onglet **Serveur réel** |
| `POST /transactions` · `/transactions/rechargement` | `Simulateur terminal`, onglet **Terminal de paiement** |
| `GET /zones` | `Zones` — référentiel du serveur, alimente les listes déroulantes |
| `GET /droits` · `POST /droits` · `DELETE /droits/{id}` | `Zones` — octroi et reprise d'un accès |
| `GET /cartes` · `POST /cartes/{id}/revoquer` | `Cartes` — parc réel et révocation définitive |
| `GET /acces` | Journal des passages, lisible par l'encadrement |
| `GET /alertes` · `PATCH /alertes/{id}` | `Alertes IA` — file du serveur, distincte de celle du moteur local |
| `GET /audit` · `/verifier-integrite` · `POST /checkpoint` | `Journal d'audit` — chaîne du serveur, vérification, ancrage Ed25519 |

### Ce que le serveur impose à l'interface

Trois contrôles du backend se lisent directement dans les écrans :

- **La zone n'est plus saisissable au badgeage** : elle vient de l'inscription du
  lecteur. L'écran l'affiche, il ne la propose pas.
- **La liste des terminaux se restreint au type de l'opération** : un lecteur de
  porte n'apparaît pas dans l'onglet paiement, et réciproquement.
- **Le pointage a quitté `Mon espace`** pour le simulateur de terminal : il suppose
  une carte présentée à un lecteur, pas un bouton dans un navigateur.

### Le simulateur devient un vrai terminal

L'onglet **Serveur réel** ne rejoue plus un scénario : il exécute le protocole
d'authentification de carte du backend. `POST /acces/defi` fournit un aléa, le
navigateur y répond par `HMAC(HMAC(clé maître, UID), défi)` — la transposition
exacte de `backend/securite/anti_clonage.py`, vérifiée octet pour octet contre
l'implémentation Python — et l'opération suit.

Quatre opérations partagent ce préambule : badger, pointer, payer, et rien pour
créditer (la carte n'y prouve rien, c'est le compte d'encadrement qui engage).

Les boutons **Présenter une carte clonée** et **Payer avec une carte clonée**
rejouent l'opération avec une clé maître tirée au hasard : l'UID est authentique,
le secret ne l'est pas, le serveur répond 401 dans les deux cas. C'est
l'anti-clonage montré plutôt qu'affirmé — et le second bouton n'existe que depuis
que le débit exige lui aussi cette preuve.

Deux secrets se saisissent dans cet écran — clé d'API du terminal, clé maître — et
c'est assumé : la page *joue le rôle* du lecteur et de la carte, comme le fait
`carte/simulateur.py`. Sur une installation réelle, ces valeurs vivent dans le
module de sécurité du lecteur, jamais dans un navigateur.

### Ce que l'API ne couvre pas

Le modèle du serveur reste plus étroit que celui de la maquette, et les écrans le
disent au lieu de le masquer : une étiquette **API** ou **Simulation locale**
marque l'origine de chaque bloc de données.

- Pas de référentiel des employés : les alertes et le journal d'audit du serveur
  désignent des identifiants numériques, sans fiche à laquelle les rattacher.
- Pas de provisioning : créer un employé, une carte ou un terminal, et faire
  tourner les clés d'API, passe toujours par `db/seed.py`. C'est le seul
  catalogue encore codé en dur côté front (`lib/api/adapters.ts`, liste des
  terminaux).
- Aucun scoring côté serveur : les alertes du backend s'affichent sans facteurs
  explicables, et le score d'anomalie y suit la convention `[-1, 1]` de
  l'Isolation Forest, converti pour l'affichage.
- Aucune route d'identité : la session s'affiche sous le matricule saisi, le JWT
  ne portant que l'identifiant et le rôle.
- Les zones du serveur (quatre) et celles de la maquette (dix) restent deux
  référentiels distincts ; seules les premières ont des identifiants que l'API
  reconnaît.

---

## Couverture du document de conception

| Élément conçu | Où il est implémenté |
|---|---|
| Architecture en cinq couches | Carte et terminaux simulés dans `pages/Terminal.tsx` ; backend et monétique dans `store/useStore.ts` ; IA dans `lib/ai.ts` ; cybersécurité dans `lib/crypto.ts` + `lib/audit.ts` ; tableau de bord dans `pages/TableauDeBord.tsx` |
| Les 8 entités de l'ERD | `types/index.ts` — `Employe`, `Carte`, `ZoneAcces`, `AccesJournal`, `Transaction`, `Presence`, `AlerteIA`, `JournalAudit` |
| Les 3 acteurs humains + le moteur IA | `config/navigation.ts` (droits par rôle) et `components/layout/AppShell.tsx` |
| Cas d'utilisation « badger, payer, consulter » | `pages/Terminal.tsx`, `pages/MonEspace.tsx` |
| Cas d'utilisation « gérer les accès, tableau de bord RH » | `pages/Zones.tsx`, `pages/Presence.tsx`, `pages/Employes.tsx` |
| Cas d'utilisation « alertes, audit, révocation » | `pages/Alertes.tsx`, `pages/Audit.tsx`, `pages/Cartes.tsx` |
| **Diagramme de séquence « badgeage suspect »** | Rejoué pas à pas dans `pages/Terminal.tsx` — chaque étape du diagramme apparaît dans la trace d'exécution |
| Journal d'audit HMAC-SHA256 | `lib/crypto.ts` (SHA-256 et HMAC implémentés), `lib/audit.ts` (chaînage et vérification), `pages/Audit.tsx` (démonstration d'altération) |
| Détection de fraude | `lib/ai.ts` — 9 règles de badgeage + 4 règles de paiement, score explicable de 0 à 100 |

---

## Architecture du code

```
src/
├─ types/           Les 8 entités, rôles, énumérations et libellés
├─ lib/
│  ├─ api/
│  │  ├─ client.ts      Transport : jeton, erreurs typées, base d'URL
│  │  ├─ types.ts       Contrats du serveur, en casse serpent
│  │  ├─ endpoints.ts   Les 16 routes, groupées par domaine backend
│  │  └─ adapters.ts    Traduction contrats serveur → modèle d'interface
│  ├─ anticlonage.ts Défi-réponse HMAC — la moitié « carte » du protocole
│  ├─ terminalApi.ts Badgeage et paiement réels, avec trace d'exécution
│  ├─ useRequete.ts  Chargement d'une ressource : en cours / échec / données
│  ├─ crypto.ts     SHA-256 et HMAC-SHA256 (sans dépendance, vérifiés RFC)
│  ├─ audit.ts      Chaînage de la piste d'audit et vérification d'intégrité
│  ├─ ai.ts         Moteur de détection d'anomalies à score explicable
│  ├─ rules.ts      Règles de contrôle d'accès et de monétique
│  └─ format.ts     Formatage localisé fr-FR (dates, F CFA, durées)
├─ data/seed.ts     Générateur déterministe de 30 jours d'historique
├─ store/
│  ├─ useStore.ts   État central + toutes les opérations métier simulées
│  ├─ useApi.ts     Session serveur : jeton, identité, santé, clés du terminal
│  └─ selectors.ts  Agrégations dérivées (KPI, séries temporelles)
├─ components/
│  ├─ ui/           Kit de composants (boutons, tableau, dialogues, étiquettes…)
│  ├─ charts/       Graphiques recharts pré-thémés
│  └─ layout/       Shell applicatif, navigation, barre supérieure
├─ config/          Arborescence de navigation et droits par rôle
└─ pages/           Les 13 écrans
```

Deux stores cohabitent parce que deux mondes cohabitent : `useStore` détient la
maquette et ses opérations simulées, `useApi` le lien avec le serveur. Aucun des
deux ne prétend être l'autre, et l'API ne couvrant qu'une partie des écrans, les
fondre reviendrait à masquer où passe la frontière.

### Trois partis pris

**Le moteur IA est explicable.** Chaque règle qui se déclenche ajoute un poids au score
*et* une phrase en français au tableau `facteurs`. L'administrateur sécurité lit donc
pourquoi une alerte a été levée, pas seulement qu'elle l'a été. Le contrat de sortie
(`score` 0-100 + `facteurs`) est indépendant de l'implémentation : brancher un modèle
entraîné à la place des règles ne change rien à l'interface.

**Le jeu de données est produit par le vrai moteur.** `data/seed.ts` génère les
badgeages chronologiquement et les passe dans `analyserBadgeage`. Les alertes de
l'historique sont donc exactement celles que produirait le simulateur sur les mêmes
entrées — aucune alerte n'est écrite en dur, et l'historique ne peut pas diverger du
comportement live.

**L'intégrité de l'audit est démontrable.** SHA-256 et HMAC-SHA256 sont implémentés
dans `lib/crypto.ts` et validés contre les vecteurs RFC. La page `Audit` propose de
falsifier une entrée pour voir la vérification tomber en panne et désigner l'entrée
fautive : c'est la non-répudiation, montrée plutôt qu'affirmée.

### Ce qui relèverait du backend

Trois raccourcis de la maquette ont été levés depuis le branchement sur l'API :
l'authentification passe désormais par `POST /auth/login`, l'authentification
mutuelle carte/terminal est réellement jouée contre le serveur, et la piste
d'audit du backend est lue et vérifiée par lui.

Il en reste, qu'une mise en production doit traiter :

- La clé HMAC de la maquette (`CLE_AUDIT_DEMO`) est côté client pour rendre la chaîne
  locale vérifiable hors ligne. Celle du serveur, elle, ne sort jamais : le front n'en
  lit que le résultat.
- Le jeton d'accès vit dans `sessionStorage`, donc reste lisible par tout script de la
  page. La cible est un cookie `HttpOnly` ; à défaut, il disparaît au moins à la
  fermeture de l'onglet.
- Les clés du simulateur de terminal se saisissent dans le navigateur. Un lecteur réel
  les tient dans son module de sécurité.
- Le chiffrement AES au repos relève du backend ; l'écran `Sécurité` n'en affiche que
  la configuration.

---

## Choix techniques

| Brique | Choix | Raison |
|---|---|---|
| Framework | React 19 + TypeScript | Retenu dans le document de conception ; le typage protège un modèle de données à 8 entités |
| Build | Vite | Démarrage à froid rapide, découpage par route en une ligne |
| Styles | Tailwind CSS v4 | Jetons de design centralisés dans `index.css`, pas de CSS mort |
| État | zustand | Un store, aucun *provider* à empiler ; sélection champ par champ |
| Graphiques | recharts | Composants React, responsive natif |
| Icônes | lucide-react | Famille homogène, épaisseur de trait constante |

## Palette

Les jetons vivent dans [`src/index.css`](src/index.css) ; aucun composant ne
manipule de valeur brute.

**Neutres graphite plutôt que bleu nuit.** Un site industriel est fait d'acier et
de béton — des gris neutres. Les neutres bleu-marine saturés produisent l'aspect
« écran de science-fiction » qui trahit une interface décorative.

**Accent bleu de signalisation plutôt que cyan.** La norme ISO 3864 attribue une
couleur à chaque intention : rouge = danger, ambre = avertissement, vert = état
sûr, bleu = action obligatoire. L'accent porte les boutons, la navigation active
et le focus : c'est une action attendue, donc du bleu.

Corollaire — et c'est le point qui compte pour une console de sécurité : vert,
ambre et rouge restent **réservés aux états**. Un accent ambre, pourtant la
couleur d'usine par excellence, mettrait chaque bouton en concurrence avec les
alertes ; une alerte qui ne se distingue plus du décor n'alerte plus personne.

**Deux teintes par couleur fonctionnelle.** Sur fond sombre, un accent a deux
métiers opposés : en texte il doit être clair pour se détacher, en aplat il doit
être profond pour porter du blanc sans éblouir. D'où le couple `accent` /
`accent-strong`, et le même dédoublement pour `danger`.

## Accessibilité

Le référentiel visé est WCAG 2.1 niveau AA. Les valeurs ci-dessous sont mesurées,
pas estimées :

- Toutes les paires texte/fond ≥ 4,5:1 — la plus juste étant `text-dim` à 4,53:1
- Bordures de contrôles ≥ 3:1 contre le fond réel des champs (WCAG 1.4.11)
- Séries de graphiques distinguables sans perception du rouge : ΔE 61,6 sous
  protanopie, 86,9 sous deutéranopie (simulation Viénot 1999, ΔE CIE76)
- Le sens n'est jamais porté par la couleur seule : chaque statut s'accompagne d'un mot
- Navigation complète au clavier, focus visible, focus piégé dans les dialogues et
  restitué à la fermeture, lien d'évitement vers le contenu principal
- Cibles tactiles d'au moins 44 px, tableaux avec `aria-sort`, formulaires avec label
  visible et erreur annoncée par `role="alert"`
- `prefers-reduced-motion` respecté, y compris par les graphiques
