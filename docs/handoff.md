# Reprendre le projet

Écrit le 30 décembre 2026, pour la personne ou l'agent qui continue sans avoir suivi le début. Ordre de lecture : ce fichier, [CLAUDE.md](../CLAUDE.md), l'[état du plan maître](superpowers/plans/2026-12-24-master-plan.md#état-au-26-décembre-2026), puis le plan de la phase concernée.

## Où en est le projet

- L'application est complète pour créer, composer, partager, exporter, produire des atlas et des séries, administrer. Tout est essayé contre un Portal **simulé** et quelques couches publiques sans connexion.
- **Jamais vérifié :** un vrai Portal avec connexion, son service d'impression, un vrai modèle de langage, un imprimeur, un lecteur d'écran, Firefox et Safari.
- Aucune des phases 2 à 6 n'est close : chacune attend au moins l'avis d'une personne.

## Changer d'hébergeur git

1. Pousser `main` et les quatre branches du tableau suivant. Les autres branches sont d'anciens états de travaux déjà fusionnés en un seul commit, ou abandonnés : ne pas les emporter.
2. Protéger `main` : demande de fusion obligatoire, branche à jour, historique linéaire, pas d'envoi forcé. Contrôles exigés : `guards`, `lint`, `types`, `unit`, `hadolint`, `smoke`, `browser`, `pdf`.
3. Recréer les secrets. Aucun hébergeur ne les rend lisibles : reprendre les valeurs à leur source.

| Secret | Rôle | Sans lui |
| --- | --- | --- |
| `FORBIDDEN_TERMS` | termes à ne jamais publier, un par ligne | **`guards` échoue, et plus rien ne fusionne** |
| `NIGHTLY_PORTAL_URL`, `NIGHTLY_REQUESTS` | contrôle de nuit sur de vraies couches publiques | ce contrôle-là ne mesure rien et le dit ; `public-layers` tourne sans secret |
| `NIGHTLY_MAPS` | contrôle de nuit des cartes, avec la branche `exits` | idem |
| `MISTRAL_API_KEY` | campagne d'évaluation, lancée à la main | pas de mesure du modèle |

4. Les travaux sont dans `.github/workflows` et utilisent `ubuntu-latest`. Ils sont écrits pour être portables vers Gitea, **mais n'y ont jamais tourné**. À adapter ou vérifier en premier : la publication des images vise `ghcr.io` (`REGISTRY` dans `ci.yml`), et la vérification qu'ils sont privés lit l'API de GitHub (`PACKAGES_API`) ; ailleurs, rien n'est publié tant que ce n'est pas adapté, l'envoi de fichiers (`upload-artifact`), les déclenchements de nuit.
5. Si le nouveau dépôt est privé, [ADR-62](adr/0062-temporary-github-forge.md) et la section « Dépôt public et neutre » de CLAUDE.md sont à relire : c'est une décision à prendre, pas un oubli.

6. Emporter l'étiquette `phase-0` (`git push --tags`). Les textes des demandes de fusion ne suivent pas, mais chaque commit de `main` porte celui de la sienne.

**Hors du dépôt, à transmettre à la main**, parce que le dépôt est public : la spécification fonctionnelle et technique, et la liste des termes interdits.

## Préparer sa machine

La mise en route est dans le [README](../README.md#développer). Ce qui surprend :

- **Les hooks refusent tout commit** sans liste de termes interdits : la mettre dans un fichier `forbidden-terms.txt`, à côté du dossier du dépôt et jamais dedans, ou donner son chemin dans `FORBIDDEN_TERMS_FILE`.
- **Les essais de base sont sautés sans échec** si `TEST_DATABASE_URL` manque. Exemple avec un PostgreSQL local d'essai : `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5432/postgres`. Lire le nombre d'essais sautés avant de croire un vert.
- `HEAVY_LOCK`, demandé par CLAUDE.md, servait à partager une machine avec un autre projet. Sur une machine à soi, `export HEAVY_LOCK=env` lance la suite directement.

## Travaux commencés, à finir

Dans cet ordre. Joindre `main` à chacun avant de continuer. Les demandes sont fusionnées en un seul commit : une fusion ordinaire peut signaler de faux conflits sur des lignes déjà présentes.

| Branche | Contenu | État | Reste |
| --- | --- | --- | --- |
| `train/exits-1` | cartes de l'éditeur au fichier, contrôle de nuit, atlas chronométré, parcours au clavier seul (3.9, 5.2g, 5.4c) | écrit | seconde relecture de 3.9c : rejouer trois cartes, Ctrl+Z, puis aperçu et export aussitôt ; carte vide, couleurs échangées, légende fausse et points retirés doivent faire rougir `maps-exit`. Ce fichier n'est jamais passé en entier d'un seul coup en local. Rejouer `map-editor`, `map-page`, `map-print`, `map-export` |
| `phase-4/4.3d` | filtres ET/OU, statistique propre à une infographie | protection des petits effectifs attaquée deux fois, **acceptée à `a0c579ae`** | la suite n'est **ni finie ni relue** : elle corrige la relecture d'usage, détaillée plus bas |
| `phase-4/4.4e` | liste des blocs, repères de page | en cours, posé sur 4.3d | reprendre 4.3d, finir, relire |
| `phase-5/atlas-zip` | atlas en ZIP, un PDF par entité ([ADR-58](adr/0058-atlas-mode.md)) | **essais seuls, rouges exprès** | écrire le code ; `packages/server/src/atlas/zip.ts` existe et n'est pas branché |

Relecture d'usage de 4.3d, à vérifier point par point :

1. un filtre ou une statistique propre reste dit au lecteur, même si le libellé et les sources sont écrits à la main : avertissement avant l'export et texte de remplacement ;
2. un bloc refusé à cause de la statistique propre d'un voisin nomme ce voisin ;
3. après « Retirer » une condition, le focus reste dans la section et la zone d'état l'annonce ;
4. « 3,5 » est accepté dans les valeurs ; « Entre deux dates » n'est proposé que là où il marche ;
5. changer d'indicateur dit que le filtre est parti ;
6. « écart type (échantillon) » est écrit à l'écran.

Prévu et pas commencé :

- **atlas en PDF accessible**, d'abord sans cartes, refusé au lancement si la page en a une ; contrôles d'avant export à partager avec le service (`packages/app/src/export/preflight.ts`) ;
- **atlas en PDF pour imprimeur** : mesurer le temps et le poids par page avant de promettre 280 entités ;
- **export A3 délégué** (4.6f) : mis de côté. L'export A3 direct marche, page ouverte.

Les documents de clôture (README, installation, essais, pilote, plan maître) n'ont été relus par personne d'autre que leur auteur. L'installation complète est à rejouer sur la dernière version.

## Décisions prises en route

Les grandes décisions sont dans [docs/adr](adr/README.md) ; le prochain numéro libre est 79. Celles-ci les précisent. Les choix provisoires de chaque phase sont dans les fichiers `phase-N-questions.md`, à côté des plans.

**Lire les plans des phases 2 à 6 comme une archive** : écrits avant le code, ils s'ouvrent sur « Brouillon » et leurs cases n'ont pas été cochées. Seul l'état du plan maître, et leur tableau « Sortie de phase », disent ce qui est fait.

**Petits effectifs**
- Un seuil par source : le plus haut de tout le catalogue publié, versions retirées comprises. Une valeur protégée n'est jamais montrée comme 0. Pas de tendance sous 30.
- Minimum, maximum, écart type, statistique propre et filtre sont refusés dès qu'une couche du service a un seuil. Avec 4.3d, une statistique propre n'est permise que sur la couche d'un indicateur publié sans seuil, avec un seuil d'au moins 5.
- Atlas et séries sont refusés en entier si la donnée a un seuil. Plusieurs pages à seuil sont jugées ensemble.
- **Limite connue :** deux adresses publiées pour les mêmes données, l'une avec seuil et l'autre sans, ne sont pas reconnues. Donner le même seuil aux deux.
- Une édition est figée : son fichier peut être refait avec ses chiffres simples après la pose d'un seuil.

**Documents et cartes**
- 4 pages par document, 4 cartes par page, 2 cartes vivantes. Une couche protégée bloque l'export même cachée. Chaque export réimprime les cartes.
- Nouvelles pages en `grid@2` ; `grid@1` ne change jamais. Les anciennes cartes gardent leur aspect.
- `TRUSTED_URLS` reçoit le jeton ; `PUBLIC_URLS` est lu sans jeton.
- Atlas : 280 entités au plus. Série : 30 au plus, infographies séparées. Migration des séries : `0021` ; le numéro `0017` n'a jamais servi.

**Assistant**
- Éteint par défaut. La demande part au modèle telle qu'elle est écrite ; les textes et les chiffres de la page n'y partent jamais ([ADR-77](adr/0077-assistant-context.md)). Une étape ne change que ce que son libellé dit. Tout texte libre du modèle porte « non vérifiée ».

**Contrôles**
- Une limite de poids ou de durée ne monte jamais. Peser comme la CI, avec les cartes : `MAP_RESOURCES=included pnpm exec vite build packages/app`, puis `node scripts/weights.mjs packages/app/dist --pending src/icons/data.json`. La planche des séries est à 0,3 Ko de sa limite.
- Les images se construisent sans `packages/map` : l'application ne l'importe qu'à la demande.

## Méthode suivie

1. Un auteur écrit, essai rouge d'abord ; un autre agent relit et cherche à casser ; l'auteur corrige ; seconde relecture courte. Pour la protection des données, une attaque dédiée.
2. En local, seulement les essais touchés, un navigateur à la fois. La CI joue tout.
3. Une fusion à la fois, contrôles verts sur le commit relu, `main` verte avant et après. Si `main` est rouge, seule la réparation passe.
4. Un essai instable se corrige par sa cause. Deux causes déjà vues : un geste lancé avant la fin de l'ouverture (attendre la demande `/model`), et un clic sur un bouton que des réglages encore en chargement déplacent.

## Défauts connus, acceptés

- **À corriger, pas accepté :** partager une infographie n'est pas écrit dans le journal d'audit, alors que l'[ADR-59](adr/0059-service-defaults.md) le demande. Une ligne de la trace des exports garde son auteur au-delà de 12 mois.
- Une carte de chaleur : sa place est comparée entre l'aperçu et le fichier, pas avec l'éditeur, car le faux service la dessine autrement.
- Mesures au-dessus de leur budget indicatif : déplacement au clavier 153 ms pour 100, annulation sur 4 pages 152 pour 100, passage A4 vers A3 491 pour 300.
- « Avancé » descend pendant le chargement des réglages d'un graphique : un clic à cet instant peut se perdre.
- Un geste commencé juste après Ctrl+Z peut être perdu. Deux onglets, ou un rechargement, peuvent figer deux éditions.
- Une infographie de plus de 50 000 valeurs, une fois migrée, peut être refusée. Une édition ne peut pas être supprimée.
- Une page très chargée (environ 350 000 traits) approche les 60 s d'export ; un SVG trop lourd est refusé après 40 s.
- La vignette d'une série laisse les cartes vides.
- Sur une machine sans carte graphique, une carte en densité de points met plusieurs secondes à s'afficher : des milliers de points à peindre. Vu sur les machines de la CI, pas mesuré ailleurs.
- Une personne qui n'a jamais ouvert MapStudio ne peut pas recevoir un transfert.
- Après un déploiement, les onglets ouverts sur l'ancienne version sont à recharger.
- Sous forte charge, quelques essais dépassent leur délai en local (`useBlockData`, `protection`, `purge`, `named-versions`).

## Avant la mise en service, par une personne

1. Les essais de [real-portal.md](real-portal.md) sur un vrai Portal : connexion, couches protégées, impression, travaux longs.
2. La réponse d'Esri sur le SDK ([ADR-74](adr/0074-map-sdk-redistribution.md)), ou sa propre image avec les cartes.
3. La relecture humaine des seuils de protection. D'ici là, ne publier aucun indicateur à seuil.
4. Une sauvegarde restaurée pour de vrai, gardée hors de la machine, et une surveillance de `/health`.
5. L'audit d'accessibilité, l'avis d'un imprimeur, les revues de sécurité et de protection des données.
6. Les valeurs de référence du pilote ([pilot.md](pilot.md)), puis le pilote lui-même.
