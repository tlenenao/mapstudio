# ADR-55 · Valeurs de référence toujours calculées

- **Statut** : acceptée, en écart avec la recommandation initiale.
- **Contexte** : comparer une entité à un niveau de référence suppose une valeur traçable.
- **Décision** : toute valeur de référence est calculée depuis une couche du Portal. Une comparaison à un niveau plus large n'est offerte que si l'indicateur dispose d'une couche déclarée pour ce niveau.
- **Conséquences** : sans cette couche, la comparaison n'apparaît pas ; la fournir est un prérequis de déploiement.
- **Écartées** : valeur du niveau le plus large saisie à la main.
