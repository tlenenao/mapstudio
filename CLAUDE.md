# MapStudio

Application web autonome qui compose des infographies (chiffres, graphiques, cartes, textes) à partir d'un Portal ArcGIS Enterprise 11.5 et les exporte en qualité d'impression.

- Décisions : [docs/adr](docs/adr/README.md). Elles sont prises : les appliquer, signaler une contradiction, ne pas les rediscuter.
- État, travaux commencés et décisions prises en route : [reprendre le projet](docs/handoff.md).
- Tâches, dépendances et zones : [plan maître](docs/superpowers/plans/2026-12-24-master-plan.md), puis le plan de la phase en cours dans le même dossier.

## Principes

1. **Fluidité** : chaque geste a un retour visible immédiat ; aucun travail n'est perdu.
2. **Élégance** : un export est publiable tel quel, grâce aux gabarits et aux règles, pas au talent de l'auteur.
3. **Éventail graphique** : beaucoup de représentations, toutes lisibles et vectorielles.

En cas de conflit : **justesse et lisibilité des données, puis fluidité, puis richesse graphique**. Une option qui nuit à la lecture ou ralentit l'éditeur est réservée au mode avancé.

## Paquets

Monorepo pnpm, dossiers `packages/<nom>`, importés sous `@mapstudio/<nom>`.

| Paquet | Rôle | Interdit |
| --- | --- | --- |
| `core` | Définition, grille, faits, graphiques, patchs, schémas Zod | Tout import `@arcgis/*` ou `@esri/*` |
| `data` | Requêtes agrégées, cache, calculs en Worker | `@arcgis/*` ; garder des lignes après la session |
| `auth` | OAuth2 PKCE, jeton, rafraîchissement | `@arcgis/*` |
| `map` | Adaptateur carte, seul à importer `@arcgis/core` | `@esri/*` ; exposer un objet du SDK |
| `ui` | Jetons de style, composants React Aria | `@arcgis/*`, `@esri/*` |
| `app` | Écrans : bibliothèque, éditeur, administration, `/render` | `@arcgis/*`, `@esri/*` ; appeler ArcGIS directement |
| `server` | API Fastify, file de travaux, passerelle vers le modèle | `@arcgis/*`, `@esri/*` ; jeton dans la passerelle |
| `render` | PDF, PNG et SVG depuis un document calculé ; coupures de ligne sans navigateur ouvert ([ADR-68](docs/adr/0068-line-breaks-without-browser.md)) | `@arcgis/*`, `@esri/*` ; recevoir un jeton ou des lignes de données |

- ArcGIS REST JS (`@esri/*`) : `data` et `auth` seulement. Le lint et `packages/workspace.test.ts` refusent toute violation.
- La définition JSON est la seule source de vérité ; écran, export et assistant la modifient par patchs.
- L'éditeur et l'export partagent le même code de rendu.
- Les données sont lues par le navigateur avec le jeton de la personne. Seule exception : le jeton délégué des travaux longs ([ADR-60](docs/adr/0060-delegated-token-jobs.md)).
- Aucun jeton dans un journal. Polices et ressources auto-hébergées, aucun CDN.
- Exclus : Tailwind, CSS-in-JS, Redis, ECharts, Calcite, React Hook Form, Dexie, Arquero ([ADR-01](docs/adr/0001-standalone-front-end.md), [ADR-28](docs/adr/0028-custom-svg-charts.md), [ADR-29](docs/adr/0029-dedicated-postgresql.md), [ADR-31](docs/adr/0031-lightweight-front-end.md)).

## Commandes

```sh
# Node et pnpm figés, installés selon le README, dans chaque worktree ; un Node système plus ancien fait échouer des tests
export PATH="$PWD/.tools/node/bin:$PWD/.tools/node_modules/.bin:$PATH"
node scripts/setup-hooks.mjs    # une fois par worktree : hooks et gitleaks
pnpm install --frozen-lockfile
pnpm lint                       # Biome, avertissements compris
pnpm types                      # tsc, puis core seul, sans DOM ni Node
pnpm test                       # Vitest ; un seul dossier : pnpm vitest run packages/<nom>
node --test scripts/*.test.mjs  # scripts du dépôt
node scripts/licenses.mjs       # inventaire des licences ; code 1 sur une licence non permise
node scripts/icons.mjs          # pictogrammes, après un changement de scripts/icons.json
# Navigateur complet (back.spec.ts) et sans écran, une fois par version de Playwright ; la variable garde les navigateurs des autres projets dans le cache commun
PLAYWRIGHT_SKIP_BROWSER_GC=1 pnpm exec playwright install chromium
pnpm exec vite build packages/app && node scripts/weights.mjs packages/app/dist --pending src/icons/data.json
LANE=0 pnpm exec playwright test  # application construite, en-têtes de production ; port 21000 + 10 × LANE
```

Versions exactes, jamais de `^` ni de `~`. Node : `.nvmrc`. Scripts du dépôt en Node, fins de ligne LF.

## TDD

1. Écrire un test et constater qu'il échoue pour la bonne raison.
2. Écrire le minimum de code qui le fait passer.
3. Nettoyer, tests verts.

- Horloge, aléa et réseau figés. Aucun accès réseau : réponses enregistrées, serveur OAuth et modèle simulés.
- Couverture d'au moins 90 % sur `core` et `data`. Gabarits et habillages : captures, produites et comparées par la CI seule.
- Ne jamais désactiver, ignorer ou assouplir un test pour obtenir le vert.
- Exception : un spike se fait hors TDD et hors dépôt ; seul son résultat entre, en ADR.

**Fini** = tests, types, lint, budgets de poids et axe-core verts, revue par un autre agent, CI verte sur la branche, puis sur `main` après fusion. Les budgets de fluidité restent indicatifs tant que la CI est hébergée ([ADR-62](docs/adr/0062-temporary-github-forge.md)).

## Budgets

| Mesure | Limite |
| --- | --- |
| Retour visuel d'une interaction ; INP | 100 ms ; 200 ms |
| Glisser, redimensionner, pivoter | 60 images/s, aucune requête pendant le geste |
| Changement de données en cache ; nouvelle requête | 300 ms ; 1,5 s |
| Ouverture ; première carte | 2 s ; 4 s |
| PDF A4 ; A3 à 300 dpi | 15 s ; 60 s |
| JavaScript envoyé, en Brotli : bibliothèque ; éditeur sans SDK | 150 Ko ; 350 Ko |
| Mémoire : service ; rendu ; PostgreSQL | 300 Mo ; 1,5 Go ; 512 Mo |

Fil principal : jamais bloqué plus de 50 ms. Deux cartes vivantes au plus. SDK chargé au premier cadre carte.
Accessibilité WCAG 2.1 AA : tout geste au pointeur a un équivalent clavier.

## Dépôt public et neutre

- Rien qui révèle l'organisation, sa nature, son lieu, un hôte, un identifiant ou une personne, même indirectement : code, tests, commits et demandes de fusion compris.
- Vocabulaire : « l'organisation », « le Portal cible », « zonage », « entité », « niveau de référence ». Aucun niveau géographique, projection ou licence en dur : ce sont des réglages.
- Configuration en variables d'environnement ; exemples aux valeurs fictives.
- Données versionnées : portail d'exemple de l'éditeur ou synthétiques, rien d'autre.
- Terme interdit détecté : corriger sans l'écrire nulle part. Secret poussé : le révoquer, l'effacer ne suffit pas.
- Langues : code en anglais ; interface, `CLAUDE.md` et ADR en français. Les textes de l'interface sont centralisés.

## Git et CI

- Une tâche = une branche `phase-N/<id>`, un worktree, une demande de fusion. Jamais d'envoi direct sur `main`.
- Commits atomiques, messages conventionnels en anglais. Ne jamais contourner un hook (`--no-verify`).
- Suivre la CI jusqu'à son terme ; si elle est rouge, lire les journaux et corriger la cause.
- Une fusion à la fois, branche à jour, historique linéaire. `main` rouge : plus aucune fusion avant réparation.
- `timings` rouge sur `main` : lire le journal. Une durée n'arrête pas les fusions ; un scénario qui échoue par son résultat les arrête.
- Actions GitHub épinglées par SHA et portables vers Gitea. Images construites par la CI seulement.
- Trois échecs de même cause : mettre la tâche de côté et la signaler ([ADR-67](docs/adr/0067-autonomous-execution.md)).

## Machine partagée

- Deux voies au plus, environ 2 cœurs et 4 Go en tout. Jamais deux tâches de même zone ensemble.
- Suite lourde (navigateur, couverture, build complet) : `$HEAVY_LOCK <commande>`, sans guillemets. La variable contient un préfixe de commande qui prend le verrou commun, puis lance la suite. Variable absente : la demander, ne pas lancer. Ne jamais écrire sa valeur dans le dépôt.
- PostgreSQL : port 5500, une base `mapstudio_<id>` par tâche. Applications : ports 21000 à 21099, dix par voie.
- Conteneurs nommés `mapstudio-*`. Ne toucher à aucun autre conteneur, processus ou port.
