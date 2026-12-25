# ADR-53 · Seuil de diffusion par indicateur

- **Statut** : acceptée, en écart avec la recommandation initiale.
- **Contexte** : il fallait décider où s'applique le masquage des valeurs trop faibles pour être diffusées.
- **Décision** : le référent données active le masquage pour chaque indicateur qui en a besoin, en fixant son seuil. Aucun seuil n'existe par défaut.
- **Conséquences** : le masquage suit l'agrégation et précède tout affichage, export ou envoi au modèle ; le contrôle avant export ne bloque que les indicateurs dotés d'un seuil.
- **Limite actuelle** : le contrôle d'une page entière n'existe pas encore. Une valeur masquée peut se retrouver en combinant plusieurs blocs : d'ici là, aucun déploiement avec un indicateur à seuil ([composition](../../deploy/README.md#catalogue)).
- **Corrigé depuis** : dans un tableau croisé, montrer une colonne prouvait qu'elle n'était pas vide. Le détail est dans [ADR-73](0073-masking-over-two-groupings.md). L'interdiction ci-dessus reste entière.
- **Écartées** : masquage primaire et secondaire systématique.
