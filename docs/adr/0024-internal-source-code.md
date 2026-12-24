# ADR-24 · Code interne, prêt à être transmis

- **Statut** : acceptée, amendée par [ADR-62](0062-temporary-github-forge.md) ; en écart avec la recommandation initiale (publication sous licence libre après la mise en service).
- **Contexte** : le code n'a pas vocation à être publié spontanément, mais il doit pouvoir être transmis à un tiers.
- **Décision** : le dépôt vit sur une forge interne et n'est pas publié à l'initiative du projet.
- **Conséquences** : le dépôt reste transmissible à tout moment : ni secret ni donnée, dépendances dont la licence permet la redistribution, inventaire des licences tierces produit à chaque build. La licence du projet se choisit au moment de cette transmission.
- **Écartées** : publication immédiate sous licence libre, avec ou sans copyleft.
