# ADR-12 · État de l'éditeur avec Zustand et Immer

- **Statut** : acceptée ; spike S6 : 60 images/s au glisser en CI, poste type non mesuré.
- **Contexte** : l'écran, l'export et l'assistant doivent partager une seule source de vérité.
- **Décision** : la définition JSON est le seul état de l'éditeur. Zustand la porte et Immer produit les patchs qui la modifient.
- **Conséquences** : annuler/rétablir, sauvegarde incrémentale et assistant exploitent tous le même flux de patchs.
- **Écartées** : Redux Toolkit ; Jotai.
- **Depuis le 2026-12-25** : `packages/core/src/history/draft.ts` produit ces patchs à la place d'Immer, pour alléger l'éditeur. Immer ne sert plus qu'aux tests, qui comparent les deux.

## Résultat du spike S6 (2026-12-24)

**Question** : comment déplacer un bloc à 60 images/s sans quitter la source de vérité unique ?

**Verdict** : 60 images/s atteintes sur la machine de CI, sans image manquée, avec deux cartes vivantes et trente blocs. Le poste type n'est pas mesuré. Conditions et verdict complet, dont l'INP non atteint : [ADR-71](0071-live-maps-in-editor.md).

| Travail du fil principal par image, cartes vivantes | Série 1 | Série 2 |
| --- | --- | --- |
| **`transform`, état écrit à la fin (retenu)** | 4,1 ms | 3,9 ms |
| `left` et `top`, état écrit à la fin | 5,0 ms | 5,0 ms |
| `transform`, état écrit à chaque mouvement | 4,6 ms | 5,0 ms |
| `left` et `top`, état écrit à chaque mouvement | 4,5 ms | 6,4 ms |

Une image dure 16,7 ms. Les quatre méthodes tiennent 60 images/s : la retenue est la moins coûteuse, sans être décisive à trente blocs.

**Règles** :

- Pendant un geste, la position suit une `transform` CSS appliquée directement au bloc. La définition ne change pas.
- Au redimensionnement, l'essai a écrit largeur et hauteur directement sur le bloc, sans toucher à l'état : même règle.
- Au relâchement, un seul patch écrit le résultat. Un geste compte donc pour une seule annulation.

**Non vérifié** : pivoter un bloc ; le coût d'une écriture à chaque mouvement avec l'annulation, le brouillon et les recalculs, absents de l'essai, qui devraient l'alourdir ; une page plus riche, avec grille et panneaux.
