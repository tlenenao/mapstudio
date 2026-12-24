# ADR-71 · Cartes vivantes dans l'éditeur

- **Statut** : acceptée, issue du spike S6 ; le report des changements de style sur les cartes n'a pas été essayé ; à revoir si le poste type dépasse 200 ms d'INP.
- **Contexte** : une carte vivante est une vue du SDK, dessinée par WebGL. Le spike S6 a mesuré ce qu'elle coûte pendant l'édition. Au repos, elle n'est pas redessinée et ne ralentit pas le glisser, mais elle occupe de la mémoire. Quand elle se redessine, elle occupe le fil principal 56 à 121 ms par image, sur un exécuteur sans carte graphique.
- **Décision** :
  - **Deux cartes vivantes au plus** dans l'éditeur. Les autres sont affichées en image. La tâche 3.1 fixe lesquelles sont vivantes.
  - **Aucune pause des cartes pendant un geste.** Elles restent affichées et actives.
  - **Aucun redessin de carte n'est lancé pendant que la personne agit**, c'est-à-dire tant qu'un pointeur est enfoncé, ou qu'une touche ou la molette a servi il y a moins de N ms. N est un réglage, à fixer sur le poste type. Seule exception : la carte dont la personne déplace ou zoome elle-même le contenu.
  - **Un changement de style s'applique d'abord aux blocs, puis aux cartes dès que la règle précédente le permet.** La définition change tout de suite, par un seul patch : seul l'affichage des cartes attend. L'export lit la définition. Cette règle est déduite des mesures. **Elle n'a pas été essayée.**
  - **Redimensionner le cadre d'une carte vivante** : la vue du SDK prend sa nouvelle taille au relâchement. Règle provisoire, non essayée.
  - **Un changement de données ou de filtre suit la même règle de lancement.** Son budget de 300 ms, données en cache, court à partir de la fin du geste. Après une frappe, l'attente N est comprise dans ce budget : N reste donc bien en dessous. Règle provisoire, non mesurée.
  - **L'application héberge les ressources du SDK et les caractères des étiquettes.** `packages/map` règle `config.assetsPath` et `config.fontsUrl`.
  - **Un fichier de caractères manquant est signalé** à la personne : sans lui, la carte s'affiche sans étiquettes, et seule une erreur 404 le révèle.
- **Condition** : le droit de redistribuer le fichier de caractères **n'est pas établi**. Absent du paquet npm du SDK, il est pris par défaut sur le site d'Esri. Tant que ce droit n'est pas confirmé, le fichier n'entre ni dans le dépôt ni dans une image de conteneur. S'il est refusé, il faut une autre source de caractères avant de livrer les étiquettes. Les conditions de redistribution du dossier de ressources du SDK n'ont pas été examinées : elles sont à vérifier avant de le livrer.
- **Conséquences** :
  - Les blocs suivent les règles de geste d'[ADR-12](0012-editor-state.md). Le poids du SDK est suivi selon [ADR-31](0031-lightweight-front-end.md), la fluidité mesurée selon [ADR-41](0041-reliable-performance-budgets.md).
  - Après un changement de style, les cartes gardent un moment l'ancien à l'écran.
  - Si le poste type dépasse lui aussi 200 ms au changement de couleur, la règle des deux cartes vivantes est revue dans une nouvelle ADR. Une seule carte vivante a aussi dépassé 200 ms en CI : passer à une carte pourrait ne pas suffire.
  - La mesure prévue sur le poste type porte sur une recoloration immédiate. La version différée demande sa propre mesure.
- **Écartées** : cartes mises en pause pendant le geste, ce qui le dégrade ; une seule carte vivante, sans gain au glisser et encore au-delà de 200 ms à la recoloration (216 et 296 ms) ; ressources lues sur le site d'Esri.

## Résultat du spike S6 (2026-12-24)

**Question** : avec deux cartes vivantes et trente blocs, l'éditeur tient-il 60 images/s pendant un déplacement et un INP de 200 ms au plus ?

**Verdict** :

| Critère | Machine de CI, sans carte graphique | Poste type |
| --- | --- | --- |
| 60 images/s en déplaçant un bloc, même un bloc carte | **atteint** | non mesuré |
| INP ≤ 200 ms sur toute la session | **non atteint** : 264 et 336 ms | non mesuré |

Le dépassement vient d'un seul geste : changer une couleur qui s'applique aussi aux deux cartes. L'essai en enchaîne trois, à 0,4 s d'intervalle, et l'INP est celui du pire. **Un changement isolé n'a pas été mesuré.** La cause probable est le dessin logiciel de WebGL. **Ce n'est pas prouvé**, et rien ne montre que le dépassement disparaît avec une carte graphique. Le spike reste ouvert jusqu'à la mesure sur le poste type.

**Conditions** : page synthétique, SDK 5.2.13, Chromium 161 sans fenêtre, processeur ralenti quatre fois, médiane de 5 passages, deux séries sur deux machines hébergées. Les couples de valeurs donnent la série 1, puis la série 2.

| Mesure | Cartes en image | Une vivante | Deux vivantes |
| --- | --- | --- | --- |
| Déplacer un bloc, images/s | 60 ; 60 | 60 ; 60 | 60 ; 60 |
| Déplacer le contenu d'une carte, images/s | – | 16,8 ; 13,7 | 17,1 ; 13,9 |
| Changer une couleur, INP | 24 ; 32 ms | 216 ; 296 ms | 264 ; 336 ms |
| INP de la session | 32 ; 32 ms | 216 ; 296 ms | 264 ; 336 ms |
| Cartes prêtes | – | 3,3 ; 4,5 s | 5,7 ; 7,0 s |

- **Carte au repos** : aucun redessin pendant les gestes sur les blocs, le zoom de la page et la frappe. Ces gestes répondent en 32 ms au plus.
- **Mémoire, sans carte puis avec deux cartes vivantes** : tas JavaScript, 4 puis 50 Mo ; processus de rendu, 430 puis 620 à 640 Mo ; processus graphique, ici logiciel, 104 puis 230 Mo.
- **Retour au calme après les trois changements de couleur**, deux cartes vivantes : 6,8 et 8,1 s, comptées à partir de 0,7 s après la fin du geste. Sans carte, la même mesure donne 0,7 s.
- **Sans ralentir le processeur**, l'INP de la session vaut encore 200 et 272 ms.
- **Pause par `visibility`** : au déplacement d'un bloc, l'INP passe de 24 à 56 et 72 ms.
- **Pause par `display: none`** : 56,4 et 52,9 images/s, blocage de 105 à 145 ms, et la carte se redessine pendant tout le geste.
- **Gestes enchaînés sans attendre la fin du dessin**, dans un essai préalable : déplacer un bloc carte tombe à 6 images/s et la frappe monte à 392 ms d'INP. Au calme : 60 images/s et 16 ms.
- **Ressources hébergées localement**, avec les deux réglages ci-dessus : le navigateur n'a contacté aucun hôte externe. La page d'essai n'avait pas de fond de carte. Une seule police et une seule plage de caractères (0-255) ont été essayées : « œ », par exemple, demande un autre fichier.

**Non vérifié** :

- **Le poste type**, et toute machine dotée d'une carte graphique.
- Le changement de style différé. Il déplace le dessin des cartes sans le supprimer : si la personne reprend un geste avant la fin, ce geste peut être gêné, comme dans l'essai enchaîné.
- Redimensionner le cadre d'une carte vivante : l'essai n'a redimensionné qu'un bloc de texte.
- Zoomer le contenu d'une carte : seul son déplacement a été essayé.
- Un changement de données ou de filtre.
- Le SDK face à un Portal 11.5, prévu par [ADR-38](0038-pinned-versions.md) : ni S5 ni S6 ne l'a vérifié.
- Les autres polices et plages de caractères des étiquettes.
- Cartes réelles : fond tuilé, couches distantes, données plus lourdes, étiquettes denses, réseau réel.
- Le budget de 4 s pour la première carte : le dessin logiciel et le réseau local ne permettent pas d'en juger.
- Page complète : grille, panneaux, annulation, sauvegarde, longues sessions, fuites de mémoire.
