# ADR-31 · Front léger et budgets de poids

- **Statut** : acceptée ; spike S6 : 179 Ko sans le SDK pour une page d'essai, budget de l'éditeur tenable.
- **Contexte** : le poids du JavaScript pèse directement sur la fluidité.
- **Décision** : React Hook Form, Dexie, Arquero, Tailwind et tout CSS-in-JS sont exclus. Les formulaires découlent des schémas Zod, les brouillons utilisent idb-keyval, les transformations sont des fonctions pures, et le style repose sur CSS Modules avec des variables issues des jetons.
- **Conséquences** : la CI contrôle les poids compressés : 150 Ko au plus pour la bibliothèque, 350 Ko au plus pour l'éditeur sans le SDK. Le SDK n'est chargé qu'au premier cadre carte.

## Résultat du spike S6 (2026-12-24)

**Question** : que pèse une page d'éditeur, avec et sans le SDK ?

**Verdict** : la page d'essai laisse de la marge sous les 350 Ko. Ce n'est pas l'éditeur complet : grille, panneaux et React Aria n'y sont pas.

| Poids | Compressé (Brotli) | Brut | Fichiers |
| --- | --- | --- | --- |
| Page sans SDK : React, Zustand, Immer, TipTap | 179 Ko | 618 Ko | 3 |
| SDK pour une carte | 1,6 Mo | – | 181 |
| SDK pour deux cartes | 2,3 Mo | 8,7 Mo | 229 |

**Règles** :

- La CI suit le poids du SDK à part, sans l'ajouter aux 350 Ko : il pèse bien plus que la page. Aucun plafond n'est fixé à ce stade.
- Le SDK n'est chargé qu'au premier cadre carte, comme décidé. Ses ressources sont hébergées par l'application ([ADR-71](0071-live-maps-in-editor.md)).

**Non vérifié** : le poids de l'éditeur complet ; le SDK avec d'autres types de couches ; le temps de chargement sur un réseau réel.
