# ADR-48 · Pas d'environnement de recette

- **Statut** : acceptée, en écart avec la recommandation initiale.
- **Contexte** : il fallait décider comment vérifier une version avant de l'ouvrir aux utilisateurs.
- **Décision** : les nouveautés arrivent derrière des drapeaux de fonctionnalité. Des tests de fumée suivent chaque déploiement, et la version précédente peut être rétablie en moins de 5 minutes.
- **Conséquences** : la CI et les drapeaux portent seuls la vérification préalable ; les migrations doivent être réversibles.
- **Écartées** : seconde pile dédiée à la recette.
