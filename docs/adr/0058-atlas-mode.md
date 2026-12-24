# ADR-58 · Mode atlas par zonage

- **Statut** : acceptée.
- **Contexte** : une même mise en page doit pouvoir être déclinée pour toutes les entités d'un zonage, dans un seul document.
- **Décision** : l'atlas produit une page par entité, avec données et cadrage propres, plus couverture, sommaire et index. La sortie est un PDF multipage ou une archive ZIP d'un fichier par entité.
- **Conséquences** : livré en phase 5 avec le multipage, il s'exécute sur le serveur selon [ADR-60](0060-delegated-token-jobs.md). Budget : 100 pages en moins de 15 minutes ; plus de 300 pages donnent plusieurs volumes. Une série, elle, crée des infographies séparées et modifiables.
