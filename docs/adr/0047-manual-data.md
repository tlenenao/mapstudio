# ADR-47 · Données saisies ou importées

- **Statut** : acceptée.
- **Contexte** : un bloc peut avoir besoin de chiffres absents du Portal, alors que la définition ne contient normalement aucune donnée.
- **Décision** : un bloc peut s'appuyer sur un tableau saisi ou importé (CSV, Excel) de 500 lignes au plus. Il est signalé comme donnée saisie et ne s'actualise jamais.
- **Conséquences** : c'est la seule donnée conservée dans la définition ; sa source et sa date sont imprimées ; le masquage automatique d'[ADR-53](0053-disclosure-threshold.md) ne s'y applique pas.
