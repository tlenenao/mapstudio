# ADR-18 · Actions du modèle contraintes par JSON Schema

- **Statut** : acceptée.
- **Contexte** : l'assistant du lot 2 ne doit produire que des actions connues et vérifiables.
- **Décision** : la réponse du modèle est un objet validé par le JSON Schema des actions autorisées, lui-même dérivé des schémas Zod. La première version n'emploie pas l'appel d'outils natif.
- **Conséquences** : il n'y a qu'un format à contrôler ; adopter l'appel d'outils plus tard laisserait le catalogue d'actions intact.
- **Écartées** : appel d'outils natif ; choix repoussé au début du lot 2.
