# ADR-24 · Code interne, dépôt toujours propre

- **Statut** : acceptée, amendée par [ADR-62](0062-temporary-github-forge.md) ; en écart avec la recommandation initiale (publication sous licence libre après la mise en service).
- **Contexte** : le code est destiné à un usage interne ; la forge ou l'équipe peut changer.
- **Décision** : le dépôt vit sur une forge interne et n'est pas publié.
- **Conséquences** : à tout moment, le dépôt ne contient ni secret ni donnée ; ses dépendances ont une licence qui permet la redistribution ; l'inventaire des licences tierces est produit à chaque build. La licence du projet n'est pas encore choisie.
- **Écartées** : publication immédiate sous licence libre, avec ou sans copyleft.
