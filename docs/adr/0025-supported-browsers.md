# ADR-25 · Edge et Chrome récents uniquement

- **Statut** : acceptée.
- **Contexte** : il fallait borner la matrice de navigateurs à garantir.
- **Décision** : l'éditeur est garanti sur les deux dernières versions d'Edge et de Chrome, sur le poste type des budgets.
- **Conséquences** : les tests se limitent à Chromium ; ailleurs, la bibliothèque et les exports s'ouvrent, avec un bandeau qui prévient que l'éditeur n'est pas garanti.
