# ADR-78 · Composants du navigateur quand ils rendent le même service (amende ADR-01)

- **Statut** : acceptée ; amende une conséquence d'[ADR-01](0001-standalone-front-end.md), dont la décision ne change pas.
- **Contexte** : ADR-01 dit que les composants accessibles sont construits sur React Aria. Le champ de texte et l'infobulle de cette bibliothèque pesaient environ 9 Ko, et l'éditeur dépassait son budget de JavaScript. Le navigateur sait maintenant étiqueter un champ, et placer une infobulle au-dessus du reste.
- **Décision** : les composants accessibles s'appuient sur le navigateur quand il offre le même service au clavier, au toucher et aux lecteurs d'écran (champ de texte, liste de choix, infobulle), et sur React Aria sinon (bouton, barre d'outils, dialogue, liste de vignettes, choix avec recherche).
- **Conséquences** :
  - Chaque composant garde ses tests d'accessibilité, quelle que soit sa base.
  - Une infobulle ne s'ouvre pas sous un pointeur immobile quand la personne travaille au clavier.
  - L'infobulle demande le placement par ancre : l'éditeur vise des navigateurs récents ([ADR-25](0025-supported-browsers.md)).
  - **Non vérifié** : Firefox, Safari, un vrai lecteur d'écran, une vraie saisie composée.
- **Écartées** : relever le budget de l'éditeur ; tout réécrire sans React Aria, qui reste meilleur pour les composants composés.
