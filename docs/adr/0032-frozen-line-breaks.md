# ADR-32 · Coupures de ligne figées

- **Statut** : acceptée.
- **Contexte** : un texte doit se couper au même endroit à l'écran et dans le PDF.
- **Décision** : le navigateur détermine les lignes et la césure française (par motifs) avec les polices de la charte. Le document calculé les conserve, et Chromium les affiche telles quelles côté serveur.
- **Conséquences** : écran et PDF portent exactement le même texte ; aucune mesure n'a lieu avant le chargement des polices ; le spike S4 vérifie la fidélité.
- **Écartées** : calcul par le serveur ; moteur de texte en WebAssembly.
