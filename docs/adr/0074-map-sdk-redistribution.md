# ADR-74 · Redistribution du SDK des cartes

- **Statut** : proposée ; attend la réponse du propriétaire aux trois questions ci-dessous. Personne n'a encore répondu. Précise la condition d'[ADR-71](0071-live-maps-in-editor.md).
- **Publication du SDK** : non autorisée
- **Contexte** : `@arcgis/core` 5.2.13 n'est pas sous licence libre. Son fichier `LICENSE.md`, lu dans le paquet installé le 2026-12-24, dit :

  > COPYRIGHT Esri
  >
  > All rights reserved under the copyright laws of the United States and applicable international laws, treaties, and conventions.
  >
  > This material is licensed for use under the Esri Master License Agreement (MLA), and is bound by the terms of that agreement.
  > You may redistribute and use this code without modification, provided you adhere to the terms of the MLA and include this copyright notice.

  L'accord-cadre lui-même n'a pas été examiné. Une image de conteneur publiée est une redistribution, et elle ne se reprend pas.

## Ce qui n'est pas établi

| Question | Pourquoi elle se pose | Réponse |
| --- | --- | --- |
| Mettre le code en paquet et le minifier est-il une modification ? | La construction fusionne les modules et réécrit leur texte. Elle retire la mention de chaque fichier ; la nôtre en remet une en tête de chaque morceau, ce qui ne répond pas à la question. | aucune |
| Le dossier `assets/` (Workers, wasm, traductions) suit-il la même règle ? | La licence parle de « this code » et ne nomme pas les ressources. | aucune |
| Une image publique, ou privée mais transmise à un tiers, est-elle permise ? | La licence renvoie à l'accord-cadre, conclu par chaque organisation. | aucune |

Deux autres points :

- **Les fichiers de caractères** des étiquettes ne sont pas dans le paquet : le SDK les demande au site d'Esri. Aucun droit de les copier n'est établi. Ils ne sont jamais copiés.
- **Les mentions des tiers** du SDK ne sont pas dans le paquet non plus. Son `README.md` renvoie à `https://js.arcgis.com/5.2/third-party-notices.txt`. L'inventaire de l'image `included` reproduit les mentions des paquets admis un par un (Esri, amCharts, marker.js 2), telles qu'elles sont dans ces paquets. Pour les bibliothèques libres, il ne donne que le nom, la version et la licence : **le texte de leurs mentions n'y est pas**, alors que leurs licences le demandent souvent.

## Décision

- **Sans réponse, rien du SDK n'est publié.** `MAP_RESOURCES=absent` est la valeur par défaut : l'image se construit sans `packages/map`, sans télécharger le SDK. Le dépôt n'en contient que le nom, la version et l'empreinte.
- **Qui déploie peut construire son image avec `MAP_RESOURCES=included`**, sous son propre accord avec Esri. La CI construit cette image pour la vérifier et ne l'envoie jamais.
- **L'image dit ce qu'elle contient**, par l'étiquette `mapstudio.map-resources`. `scripts/map-resources.mjs` la compare au contenu, par nom et par texte. `scripts/publish-images.mjs` ne publie que des images `absent` tant que les trois conditions ci-dessous ne sont pas réunies.
- **Les licences du SDK sont admises une par une**, par nom et version exacts, dans `scripts/licenses.mjs`. Une montée de version oblige à relire la licence.
- **Accepter cette ADR ne suffit pas à publier le SDK.** Il faut les trois : le statut « acceptée », une réponse à chaque question du tableau, avec son auteur et sa date, et la ligne « Publication du SDK » changée en « autorisée », exactement. Chacune manquante garde la publication fermée.

## Ce qui arrive dans l'application

Relevé des modules présents dans une construction `included`, avec une carte 2D, une carte web et une couche d'entités, le 2026-12-24. Beaucoup ne sont chargés que si une carte les demande, mais tous sont dans l'image. **À refaire quand le code des cartes existera.**

| Licence | Paquets présents |
| --- | --- |
| Accord-cadre d'Esri | `@arcgis/core`, `@arcgis/lumina`, `@arcgis/toolkit`, `@esri/calcite-components` |
| « Free amCharts license » | `@amcharts/amcharts5` 5.20.8 |
| Libres, déjà permises | `@esri/arcgis-html-sanitizer`, `@zip.js/zip.js`, `luxon`, `sortablejs`, `focus-trap`, `tabbable`, `@floating-ui/{core,dom,utils}`, `lit-html`, `lit-element`, `@lit/reactive-element`, `es-toolkit`, `composed-offset-position`, `svg-arc-to-cubic-bezier`, `tslib` |

- **amCharts** sert aux graphiques des fenêtres d'information. Sa licence permet de le modifier et de l'inclure dans un projet, à condition de joindre sa licence et de garder visible le lien de marque de ses graphiques. Elle interdit aussi :

  > Remove any of the amCharts copyright notices from any of the files of amCharts software.

  **La construction minifiée peut enfreindre cette ligne** : elle retire les commentaires de chaque fichier. Une mention en tête de chaque morceau qui en contient renvoie à sa licence, servie sous `/sdk/amcharts5/LICENSE` ; que cela suffise n'est pas établi. Deux autres interdictions comptent pour qui distribue l'image :

  > Sell or receive any compensation for amCharts software.
  >
  > Distribute amCharts software on its own, not as part of other application.
- **Installés mais absents de l'application**, donc non distribués : `markerjs2`, `@esri/calcite-design-tokens`, `@esri/calcite-ui-icons` et les composants `@vaadin/*`. L'inventaire de l'image `included` les nomme quand même : il part des paquets installés. Le script d'installation de `@vaadin/vaadin-usage-statistics` est refusé.
- Les Workers copiés tels quels contiennent aussi des parties de tiers. Leurs fichiers `.LICENSE.txt` sont copiés avec eux.

## Conséquences

- L'image publiée est sans cartes. Chaque installation qui en veut construit la sienne.
- Le SDK n'arrive jamais avec un écran : `scripts/weights.mjs` refuse tout import statique qui y mène et écrit son poids, sans plafond ([ADR-31](0031-lightweight-front-end.md)).
- **Écartées** : ajouter la licence d'Esri aux licences permises, ce qui laisserait passer tout paquet du même éditeur ; lire le SDK sur le site d'Esri, exclu par [ADR-71](0071-live-maps-in-editor.md) ; se fier à une variable d'environnement au moment de publier, qui peut différer de celle de la construction.
