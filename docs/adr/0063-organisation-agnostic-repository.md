# ADR-63 · Dépôt agnostique de l'organisation

- **Statut** : acceptée ; précise [ADR-54](0054-declared-zonings.md).
- **Contexte** : le dépôt est public pendant une partie du développement ; il ne doit rien révéler de l'organisation.
- **Décision** : code, documents et données ne laissent deviner ni l'organisation, ni sa nature, ni sa localisation. Les niveaux géographiques sont des zonages fournis par la configuration.
- **Conséquences** : les textes types reprennent les libellés configurés ; la CI recherche une liste privée de termes interdits ; toute organisation dotée d'un Portal peut utiliser MapStudio.
- **Écartées** : niveaux géographiques écrits dans le code.
