# ADR-31 · Front léger et budgets de poids

- **Statut** : acceptée.
- **Contexte** : le poids du JavaScript pèse directement sur la fluidité.
- **Décision** : React Hook Form, Dexie, Arquero, Tailwind et tout CSS-in-JS sont exclus. Les formulaires découlent des schémas Zod, les brouillons utilisent idb-keyval, les transformations sont des fonctions pures, et le style repose sur CSS Modules avec des variables issues des jetons.
- **Conséquences** : la CI contrôle les poids compressés : 150 Ko au plus pour la bibliothèque, 350 Ko au plus pour l'éditeur sans le SDK. Le SDK n'est chargé qu'au premier cadre carte.
