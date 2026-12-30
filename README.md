# MapStudio

MapStudio compose des infographies à partir des couches d'un Portal ArcGIS Enterprise 11.5 : chiffres clés, graphiques, tableaux, cartes et textes. Il les exporte en qualité d'impression. C'est une application web autonome, à installer chez soi avec Docker.

> **Pas encore en service.** MapStudio n'a jamais été installé avec un vrai Portal. Ce qui reste à faire est dans « [Limites](#limites) ».

## Ce que fait l'application

- **Créer** en quelques questions : un sujet, un lieu et une période, un support. Plusieurs pages déjà remplies sont proposées ; en A4, l'une d'elles est un dossier de plusieurs pages.
- **Composer** : graphiques choisis par question (« Combien ? », « Qui est devant ? »…), cartes du Portal, tableaux saisis ou importés (CSV, Excel), images, pictogrammes, formes et QR codes. Un mode avancé détache les blocs de la grille, les groupe, les range dans une liste et les fait pivoter ; il filtre un bloc et calcule une statistique propre à la page.
- **Formats** : A4, A3, carré, story, diapositive et bannière, jusqu'à 4 pages.
- **Exporter** en PDF, PDF accessible et d'archive (PDF/UA-1 et PDF/A-2u), PDF pour un imprimeur, PNG et SVG.
- **Faire vivre** : partage avec des groupes du Portal, versions nommées, éditions figées, actualisation à l'échéance, modèles, corbeille.
- **Atlas** : une même page pour chaque entité d'un zonage, 280 au plus, en un seul PDF ou en un PDF par entité dans un ZIP, navigateur fermé.
- **Séries** : une infographie séparée et modifiable par entité, 30 au plus.
- **Administrer** : catalogue de sujets et d'indicateurs, habillages, règles des couches, transfert des contenus d'une personne, journal, mesures et quotas.
- **Assistant**, facultatif et éteint par défaut : il propose des changements, que la personne accepte ou non.

Les données sont lues par le navigateur, avec les droits de la personne connectée. Aucune ligne d'une couche n'est gardée.

## Installer

Il faut Docker 28 ou plus récent et un Portal ArcGIS Enterprise où enregistrer une application.

1. [Essayer son Portal](docs/real-portal.md) avec un script, en quelques minutes et sans rien installer d'autre que Node.
2. Suivre le [guide d'installation](deploy/README.md) : réglages, proxy, catalogue, sauvegardes, montée de version.
3. Préparer les premières semaines avec la [trousse du pilote](docs/pilot.md).

L'image se construit **sans les cartes** par défaut. Pour les avoir, il faut son propre accord avec Esri : voir « [Image avec ou sans les cartes](deploy/README.md#image-avec-ou-sans-les-cartes) ».

Autres guides : le [widget pour Experience Builder](widget/README.md) et l'[adresse d'entrée](docs/entry-url.md) qui ouvre MapStudio depuis une autre application.

## Essayer

Une fois connecté, « Exemples » dans la bibliothèque ouvre des infographies toutes faites, aux données inventées, et un guide de quatre pages. Il n'y a pas de démonstration sans Portal. Pour voir l'application fonctionner avec un Portal simulé, lancer ses essais dans un navigateur (plus bas).

## Limites

**Seule une personne peut le vérifier.** Rien de ceci n'est fait :

- la connexion, les cartes, l'impression et les travaux longs avec un vrai Portal ([liste des essais](docs/real-portal.md)) ;
- un fichier accepté par un imprimeur ;
- un audit d'accessibilité, et un essai avec un lecteur d'écran ;
- le widget installé dans Experience Builder ;
- l'assistant avec un vrai modèle : seules des réponses enregistrées ont été essayées ;
- le droit de redistribuer le SDK des cartes ([ADR-74](docs/adr/0074-map-sdk-redistribution.md)).

**Dans l'application** :

- L'éditeur est garanti sur les deux dernières versions d'Edge et de Chrome ([ADR-25](docs/adr/0025-supported-browsers.md)).
- Ne pas publier d'indicateur avec un seuil de protection pour l'instant : voir « [Catalogue](deploy/README.md#catalogue) ».
- Un atlas ne sort pas à partir de données protégées par un seuil. Son PDF accessible refuse une page qui a une carte. Pour un imprimeur, une archive contient 90 entités au plus.
- PNG et SVG ne contiennent que la page affichée.

L'état de chaque tâche est dans le [plan maître](docs/superpowers/plans/2026-12-24-master-plan.md#état-au-30-décembre-2026).

## Développer

Pour reprendre le projet : [où il en est et ce qui reste](docs/handoff.md). Les règles du projet sont dans [CLAUDE.md](CLAUDE.md), les décisions dans [docs/adr](docs/adr/README.md).

Sous Linux ou WSL, prendre sur [nodejs.org/dist](https://nodejs.org/dist/) la version de Node écrite dans `.nvmrc` (archive `linux-x64.tar.xz`), et la décompresser pour que `.tools/node/bin/node` existe (`tar --strip-components=1`). Elle doit venir en premier dans `PATH` : un Node plus ancien fait échouer des tests. pnpm, à la version figée, va aussi dans `.tools/` :

```sh
export PATH="$PWD/.tools/node/bin:$PWD/.tools/node_modules/.bin:$PATH"
npm install --prefix .tools --no-save --no-package-lock --ignore-scripts "$(node -p 'require("./package.json").packageManager')"
pnpm install --frozen-lockfile
node scripts/setup-hooks.mjs
```

Il faut aussi une liste de termes interdits et, pour les essais de base, un PostgreSQL : voir « [Préparer sa machine](docs/handoff.md#préparer-sa-machine) ».

Contrôles : `pnpm lint`, `pnpm types`, `pnpm test` et `node --test scripts/*.test.mjs`.

Essais dans un navigateur, avec un Portal simulé :

```sh
PLAYWRIGHT_SKIP_BROWSER_GC=1 pnpm exec playwright install chromium
pnpm exec vite build packages/app
LANE=0 pnpm exec playwright test
```

Sur un Linux neuf, `pnpm exec playwright install-deps chromium` installe d'abord les bibliothèques du système (droits d'administration).
