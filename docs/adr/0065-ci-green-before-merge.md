# ADR-65 · CI suivie jusqu'au vert

- **Statut** : acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (échecs répétés).
- **Contexte** : il fallait décider à quelle condition une tâche peut être fusionnée.
- **Décision** : sans CI distante verte, une tâche n'est ni finie ni fusionnée. L'orchestrateur suit chaque exécution, fait corriger la cause sans affaiblir de test et gèle les fusions dès que `main` est rouge.
- **Conséquences** : `main` est protégée ; le jeton de la CLI GitHub ne vaut que pour ce dépôt ; trois échecs de même cause entraînent un arrêt et une demande au responsable ; les travaux de CI sont découpés et mis en cache, car leur durée fixe le rythme.
- **Écartées** : regarder la CI en fin de phase ; fusionner sur la foi des tests locaux.
