# ADR-54 · Zonages déclarés

- **Statut** : acceptée, précisée par [ADR-63](0063-organisation-agnostic-repository.md).
- **Contexte** : les données se lisent à plusieurs niveaux géographiques, propres à chaque déploiement.
- **Décision** : chaque niveau est un zonage que le référent données déclare à partir d'une couche de référence. Plusieurs zonages, emboîtés ou non, coexistent.
- **Conséquences** : ajouter un niveau ne demande pas de code ; chaque zonage exige une couche de référence sur le Portal.
