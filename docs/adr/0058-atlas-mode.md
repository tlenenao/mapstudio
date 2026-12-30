# ADR-58 · Mode atlas par zonage

- **Statut** : acceptée.
- **Contexte** : une même mise en page doit pouvoir être déclinée pour toutes les entités d'un zonage, dans un seul document.
- **Décision** : l'atlas produit une page par entité, avec données et cadrage propres, plus couverture, sommaire et index. La sortie est un PDF multipage ou une archive ZIP d'un fichier par entité. L'archive n'a ni couverture, ni sommaire, ni index, qui n'ont pas de sens pour des fichiers d'une page ; ses refus, sa trace et sa limite de 75 Mo sont ceux du PDF unique.
- **Conséquences** : livré en phase 5 avec le multipage, il s'exécute sur le serveur selon [ADR-60](0060-delegated-token-jobs.md). Budget : 100 pages en moins de 15 minutes ; plus de 300 pages donnent plusieurs volumes. Une donnée qui a un seuil de petits effectifs ([ADR-53](0053-disclosure-threshold.md)) n'entre pas dans un atlas, synthèse comprise : la protection vaut pour une page seule, et comparer les pages entre elles redonnerait ce qu'elle cache. L'atlas est alors refusé en entier. Une série, elle, crée des infographies séparées et modifiables.
