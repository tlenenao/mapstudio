# ADR-12 · État de l'éditeur avec Zustand et Immer

- **Statut** : acceptée.
- **Contexte** : l'écran, l'export et l'assistant doivent partager une seule source de vérité.
- **Décision** : la définition JSON est le seul état de l'éditeur. Zustand la porte et Immer produit les patchs qui la modifient.
- **Conséquences** : annuler/rétablir, sauvegarde incrémentale et assistant exploitent tous le même flux de patchs.
- **Écartées** : Redux Toolkit ; Jotai.
