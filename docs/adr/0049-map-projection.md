# ADR-49 · Projection des cartes

- **Statut** : acceptée ; reprojection à l'impression essayée par le spike S1 ([ADR-11](0011-pdf-map-overlay.md)).
- **Contexte** : il fallait fixer la projection des cartes, imprimées ou schématiques.
- **Décision** : une carte garde la projection de sa WebMap. La projection locale déclarée au déploiement est proposée si le fond la supporte ; les petites cartes SVG l'emploient toujours.
- **Conséquences** : aucun code de projection n'est écrit en dur ; l'échelle graphique est calculée au sol ; le spike S1 vérifie le changement de projection à l'impression.
