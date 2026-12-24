# ADR-23 · Règles TDD et définition de « fini »

- **Statut** : acceptée, prise par défaut.
- **Contexte** : il fallait fixer les règles de test et le moment où une tâche est terminée.
- **Décision** :
  - Tout code de production est précédé d'un test qui échoue. Horloge, aléa et réseau sont figés dans les tests.
  - Une tâche est finie si tout est vert : tests, types stricts, frontière de paquets, budgets de fluidité et de poids, axe-core, revue, puis CI distante sur la branche et sur `main` après fusion ([ADR-65](0065-ci-green-before-merge.md)).
- **Conséquences** : `core` et `data` gardent au moins 90 % de couverture ; gabarits et habillages se vérifient par captures plutôt que par tests unitaires.
