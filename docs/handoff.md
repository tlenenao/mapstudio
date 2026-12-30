# Reprendre le projet

Écrit le 30 décembre 2026, pour la personne ou l'agent qui continue sans avoir suivi le début. Ordre de lecture : ce fichier, [CLAUDE.md](../CLAUDE.md), l'[état du plan maître](superpowers/plans/2026-12-24-master-plan.md#état-au-30-décembre-2026), puis le plan de la phase concernée.

## Où en est le projet

- L'application est complète pour créer, composer, partager, exporter, produire des atlas et des séries, administrer. Tout est essayé contre un Portal **simulé**. Des couches publiques et de vrais services d'impression publics, tous sans connexion, ont aussi été essayés.
- **Jamais vérifié :** un vrai Portal avec connexion, un service d'impression qui demande cette connexion, un vrai modèle de langage, un imprimeur, un lecteur d'écran, Firefox et Safari.
- Aucune des phases 1 à 6 n'est close : chacune attend au moins l'avis d'une personne.

## Changer d'hébergeur git

1. Pousser `main` et l'étiquette `phase-0` (`git push --tags`). Rien d'autre n'est à emporter. Les textes des demandes de fusion ne suivent pas, mais chaque commit de `main` porte celui de la sienne.
2. Protéger `main` : demande de fusion obligatoire, branche à jour, historique linéaire, pas d'envoi forcé. Contrôles exigés : `guards`, `lint`, `types`, `unit`, `hadolint`, `smoke`, `browser`, `pdf`.
3. Recréer les secrets. Aucun hébergeur ne les rend lisibles : reprendre les valeurs à leur source.

| Secret | Rôle | Sans lui |
| --- | --- | --- |
| `FORBIDDEN_TERMS` | termes à ne jamais publier, un par ligne | **`guards` échoue, et plus rien ne fusionne** |
| `NIGHTLY_PORTAL_URL`, `NIGHTLY_REQUESTS` | contrôle de nuit sur de vraies couches publiques | ce contrôle-là ne mesure rien et le dit ; `public-layers` tourne sans secret |
| `NIGHTLY_MAPS` | contrôle de nuit des cartes sur un service d'impression public ; **jamais créé**. Les essais du 30 décembre 2026 étaient ponctuels, 20 impressions au plus par portail. Demander à la personne responsable avant d'en envoyer chaque nuit | idem |
| `MISTRAL_API_KEY` | campagne d'évaluation, lancée à la main | pas de mesure du modèle |

4. Les travaux sont dans `.github/workflows` et utilisent `ubuntu-latest`. Ils sont écrits pour être portables vers Gitea, **mais n'y ont jamais tourné**. À vérifier en premier : la publication des images, l'envoi de fichiers (`upload-artifact`) et les déclenchements de nuit. La publication vise `ghcr.io` (`REGISTRY` dans `ci.yml`), et la vérification que les images sont privées lit l'API de GitHub (`PACKAGES_API`) : ailleurs, rien n'est publié tant que ces deux points ne sont pas adaptés.
5. Si le nouveau dépôt est privé, [ADR-62](adr/0062-temporary-github-forge.md) et la section « Dépôt public et neutre » de CLAUDE.md sont à relire : c'est une décision à prendre, pas un oubli.

**Hors du dépôt, à transmettre à la main**, parce que le dépôt est public : la spécification fonctionnelle et technique, et la liste des termes interdits.

## Ce que de vrais services d'impression ont montré

Le 30 décembre 2026, 17 services publics ont été essayés, sans connexion. Ceux qui répondaient ont reçu les 12 mêmes cartes (8 types de styles, étiquette, transparence, fond, plusieurs couches ; PDF et PNG ; 96 et 300 dpi) :

- **10 impriment bien**, de 10.7.1 à 12.1, dont trois en 11.5 et un asynchrone : place à 0,3 mm près, bonnes couleurs, aucune couche absente. 1 à 16 s par impression.
- 1 rend parfois des cartes vides : voir « Défauts connus ». Les 6 autres n'ont donné aucune carte, à cause de leur réseau ou de leur réglage.
- En 10.7.1 et 10.9.1, le service ignore le rayon d'une carte de chaleur : ses taches sont plus petites qu'à l'écran.
- **Une police absente du serveur est remplacée par Arial sans un mot** : 9 services sur 10 n'avaient pas « Noto Sans ». À installer sur le serveur d'impression de l'organisation.

Non essayé : un service qui demande une connexion, et une mise en page autre que la carte seule (`MAP_ONLY`), que MapStudio n'utilise pas.

## Préparer sa machine

La mise en route est dans le [README](../README.md#développer). Ce qui surprend :

- **Les hooks refusent tout commit** sans liste de termes interdits : la mettre dans un fichier `forbidden-terms.txt`, à côté du dossier du dépôt et jamais dedans, ou donner son chemin dans `FORBIDDEN_TERMS_FILE`.
- **Les essais de base sont sautés sans échec** si `TEST_DATABASE_URL` manque. Prendre PostgreSQL 19, comme `deploy/compose.yaml`. Exemple avec un serveur local d'essai : `TEST_DATABASE_URL=postgres://postgres@127.0.0.1:5500/postgres`. Lire le nombre d'essais sautés avant de croire un vert.
- `HEAVY_LOCK`, demandé par CLAUDE.md, servait à partager une machine avec un autre projet. Sur une machine à soi, `export HEAVY_LOCK=env` lance la suite directement.

## Branches

Aucune branche n'est en cours : tout le travail est dans `main`. Les demandes y sont fusionnées en un seul commit. Une fusion ordinaire de `main` dans une branche plus ancienne peut donc signaler de faux conflits sur des lignes déjà présentes.

## À faire ensuite, dans cet ordre

1. **L'essai sur un vrai Portal** ([real-portal.md](real-portal.md)). C'est le plus grand inconnu : la connexion n'a jamais été essayée, ni une impression avec le jeton d'une personne. Il demande l'adresse du portail, une personne qui peut y enregistrer l'application, et un compte de test avec deux ou trois cartes sans donnée sensible. Prévoir des corrections.
2. **Une saisie avancée perdue sans avertissement** : en mode avancé, une valeur tapée mais pas validée disparaît si l'on clique un autre bloc sur la page ou une vignette. Au clavier et par la liste des blocs, elle est gardée. Contraire au premier principe du projet.
3. **Le filtre d'une adresse d'entrée** ([entry-url.md](entry-url.md)) est encore écarté en entier. Les filtres existent maintenant dans l'application (`whereOf`) : il reste à les brancher.
4. **Dire les défauts d'un atlas accessible avant le lancement.** Ils ne sont connus qu'à la première page fautive. L'éditeur a déjà la page composée : la donner à `AtlasPanel`, puis appeler `preflight(composition, 'pdf-accessible')`.
5. **L'export A3 délégué** (4.6f) : mis de côté. L'export A3 direct marche, page ouverte ; le service répond `unsupported` au travail délégué.

## Décisions prises en route

Les grandes décisions sont dans [docs/adr](adr/README.md) ; le prochain numéro libre est 79. Celles-ci les précisent. Les choix provisoires de chaque phase sont dans les fichiers `phase-N-questions.md`, à côté des plans.

**Lire les plans des phases 2 à 6 comme une archive** : écrits avant le code, ils s'ouvrent sur « Brouillon » et leurs cases n'ont pas été cochées. Seul l'état du plan maître, et leur tableau « Sortie de phase », disent ce qui est fait.

**Petits effectifs**
- Un seuil par source : le plus haut de tout le catalogue publié, versions retirées comprises. Une valeur protégée n'est jamais montrée comme 0. Pas de tendance sous 30.
- Minimum, maximum, écart type, statistique propre et filtre sont refusés dès qu'une couche du service a un seuil. Ailleurs, une statistique propre n'est permise que sur la couche d'un indicateur publié sans seuil, avec un seuil d'au moins 5.
- Atlas et séries sont refusés en entier si la donnée a un seuil. Plusieurs pages à seuil sont jugées ensemble.
- **Limite connue :** les mêmes données publiées deux fois (une vue, une autre couche), avec un seuil d'un seul côté, ne sont pas reconnues. Donner le même seuil partout.
- Une édition est figée : son fichier peut être refait avec ses chiffres simples après la pose d'un seuil.

**Documents et cartes**
- 4 pages par document, 4 cartes par page, 2 cartes vivantes. Une couche protégée bloque l'export même cachée. Chaque export réimprime les cartes.
- Nouvelles pages en `grid@2` ; `grid@1` ne change jamais. Les anciennes cartes gardent leur aspect.
- `TRUSTED_URLS` reçoit le jeton ; `PUBLIC_URLS` est lu sans jeton.
- Atlas : 280 entités au plus. Série : 30 au plus, infographies séparées. Migration des séries : `0021` ; le numéro `0017` n'a jamais servi.

**Assistant**
- Éteint par défaut. La demande part au modèle telle qu'elle est écrite ; les textes et les chiffres de la page n'y partent jamais ([ADR-77](adr/0077-assistant-context.md)). Une étape ne change que ce que son libellé dit. Tout texte libre du modèle porte « non vérifiée ».

**Contrôles**
- Une limite de poids ou de durée ne monte jamais. Peser comme la CI, avec les cartes : `MAP_RESOURCES=included pnpm exec vite build packages/app`, puis `node scripts/weights.mjs packages/app/dist --pending src/icons/data.json`. **Plusieurs écrans n'ont plus de marge**, surtout l'éditeur avec le choix d'un graphique (349,8 Ko sur 350), les cartes sans le SDK (14,9 sur 15), la planche des séries (162,5 sur 163), l'ouverture d'une série (24,7 sur 25), l'import d'un thème (14,6 sur 15) et la création (268,4 sur 270). Avant d'y ajouter quelque chose, alléger : charger à la demande un texte ou un panneau rare.
- Les images se construisent sans `packages/map` : l'application ne l'importe qu'à la demande.

## Méthode suivie

1. Un auteur écrit, essai rouge d'abord ; un autre agent relit et cherche à casser ; l'auteur corrige ; seconde relecture courte. Pour la protection des données, une attaque dédiée.
2. En local, seulement les essais touchés, un navigateur à la fois. La CI joue tout.
3. Une fusion à la fois, contrôles verts sur le commit relu, `main` verte avant et après. Si `main` est rouge, seule la réparation passe.
4. Un essai instable se corrige par sa cause. **Le 30 décembre, trois essais qui échouaient de temps en temps avaient raison** : un clic, un focus et un nouvel essai pouvaient vraiment se perdre. Deux causes déjà vues côté essais : un geste lancé avant la fin de l'ouverture (attendre la demande `/model`), et un clic sur un bouton que des réglages encore en chargement déplacent.

## Défauts connus, acceptés

- **Une carte rendue vide par le service d'impression n'est pas signalée.** Vu sur un service en 10.6.1 : 8 cartes vides ou incomplètes sur 15 impressions, sans erreur, par moments : redemandées, deux sont sorties entières. On ne sait pas si c'est cette version ou ce serveur. Piste : avertir quand le fichier n'a aucune couche alors que l'écran en dessine.
- Atlas pour imprimeur : rien ne dit qu'une carte ou une image s'arrête au bord de la page, sans fond perdu. L'export d'une page seule le dit. Une page à quatre cartes schématiques très chargées est refusée. Aucun imprimeur n'a vu de fichier.
- Avant l'export, plusieurs chiffres clés sans libellé portent tous le même nom dans la liste des problèmes.
- Le journal d'audit n'écrit ni le partage d'un style de carte, ni le retrait d'un modèle d'un groupe, ni la publication du catalogue, des habillages et des règles des couches : aucun plan ne le demande. À décider avec la protection des données. Les lignes de quota et de transfert portent le nom du compte visé.
- Cartes : une seule bande fausse entre deux repères de l'échelle d'une carte de chaleur ne fait pas rougir `maps-exit` ; les libellés de la légende n'y sont contrôlés que dans le parcours au clavier.
- Une carte de chaleur : sa place est comparée entre l'aperçu et le fichier, pas avec l'éditeur, car le faux service la dessine autrement.
- Mesures au-dessus de leur budget indicatif : selon la machine de la CI, déplacement au clavier 125 à 153 ms pour 100, annulation sur 4 pages 120 à 152 pour 100, passage A4 vers A3 359 à 491 pour 300, dialogue « refaire une page » d'une série 131 pour 100.
- « Avancé » descend pendant le chargement des réglages d'un graphique : un clic à cet instant peut se perdre.
- Un geste commencé juste après Ctrl+Z peut être perdu. Deux onglets, ou un rechargement, peuvent figer deux éditions.
- Une infographie de plus de 50 000 valeurs, une fois migrée, peut être refusée. Une édition ne peut pas être supprimée.
- La lecture du PDF rendu par le service d'impression est bornée en mémoire, pas en temps : un fichier piégé peut occuper la page quelques secondes. Le contrôle de nuit s'arrête sur une erreur devant un PDF mal fermé de plus de 100 Mo.
- Une page très chargée (environ 350 000 traits) approche les 60 s d'export ; un SVG trop lourd est refusé après 40 s.
- La vignette d'une série laisse les cartes vides.
- Un texte en arabe, en japonais ou en émojis arrête l'atlas, ordinaire comme accessible : les polices fournies n'ont pas ces signes. Un nom d'entité de 190 lettres aussi.
- Archive d'un atlas : `tar.exe` de Windows saute les noms en arabe, en japonais ou en émojis. L'explorateur et Python les lisent.
- Mode avancé : dès deux blocs choisis, la liste des blocs et les boutons de repères disparaissent, alors que les repères restent dessinés. Les repères ne sont pas dans la palette de commandes. Un bloc sans place sur la page est listé sans le dire.
- Regroupement par zone sans découpage configuré : refusé, mais le bloc de la statistique propre ne dit pas qu'il en est la cause ; son voisin le dit.
- Le nom du bloc écrit à la main est signalé avant l'export même quand les sources sont automatiques : elles citent l'indicateur, pas ce nom.
- Sur une machine sans carte graphique, une carte en densité de points met plusieurs secondes à s'afficher : des milliers de points à peindre. Vu sur les machines de la CI, pas mesuré ailleurs.
- Une personne qui n'a jamais ouvert MapStudio ne peut pas recevoir un transfert.
- Après un déploiement, les onglets ouverts sur l'ancienne version sont à recharger.
- En CI, le clic sur « Exporter… » de `create-map.spec.ts` a dépassé 5 s une fois, sur une machine lente. S'il recommence, chercher la cause plutôt que relancer.
- Sous forte charge, quelques essais dépassent leur délai en local (`useBlockData`, `protection`, `purge`, `named-versions`).

## Avant la mise en service, par une personne

1. Les essais de [real-portal.md](real-portal.md) sur un vrai Portal : connexion, couches protégées, impression, travaux longs.
2. La réponse d'Esri sur le SDK ([ADR-74](adr/0074-map-sdk-redistribution.md)), ou sa propre image avec les cartes.
3. La relecture humaine des seuils de protection. D'ici là, ne publier aucun indicateur à seuil.
4. Une sauvegarde restaurée pour de vrai, gardée hors de la machine, et une surveillance de `/health`.
5. L'audit d'accessibilité, l'avis d'un imprimeur, les revues de sécurité et de protection des données.
6. Les valeurs de référence du pilote ([pilot.md](pilot.md)), puis le pilote lui-même.
