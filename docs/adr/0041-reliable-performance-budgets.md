# ADR-41 · Mesure fiable des budgets de fluidité

- **Statut** : acceptée, prise par défaut ; amendée par [ADR-62](0062-temporary-github-forge.md) tant que la CI est hébergée.
- **Contexte** : la fiabilité des mesures de fluidité en CI restait à garantir.
- **Décision** : un exécuteur réservé joue les scénarios chronométrés, seul, avec un processeur ralenti quatre fois. La valeur retenue est la médiane de 5 passages.
- **Conséquences** : le build échoue si cette médiane dépasse 120 % du budget ; les exécuteurs partagés se limitent aux tests fonctionnels.
