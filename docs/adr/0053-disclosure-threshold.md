# ADR-53 · Seuil de diffusion par indicateur

- **Statut** : acceptée, en écart avec la recommandation initiale.
- **Contexte** : il fallait décider où s'applique le masquage des valeurs trop faibles pour être diffusées.
- **Décision** : le référent données active le masquage pour chaque indicateur qui en a besoin, en fixant son seuil. Aucun seuil n'existe par défaut.
- **Conséquences** : le masquage suit l'agrégation et précède tout affichage, export ou envoi au modèle ; le contrôle avant export ne bloque que les indicateurs dotés d'un seuil.
- **Précisée depuis** : la page entière est jugée, et les petits groupes sont réunis au lieu d'être masqués ([ADR-76](0076-one-grouping-per-page.md)). Aucun déploiement avec un indicateur à seuil avant une relecture de ce code ([composition](../../deploy/README.md#catalogue)).
- **Écartées** : masquage primaire et secondaire systématique.
