# ADR-31 · Front léger et budgets de poids

- **Statut** : acceptée ; spike S6 : 179 Ko sans le SDK pour une page d'essai ; éditeur complet non mesuré.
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

## Unité des budgets (note du 2026-12-24)

Les plafonds de 150 et 350 Ko portent sur le **Brotli** (qualité 11), en milliers d'octets. C'est l'unité du tableau ci-dessus, et désormais celle de l'envoi : la construction de l'application écrit un `.br` et un `.gz` à côté de chaque fichier de texte, et le service les envoie. La CI pèse ces `.br` mêmes, et échoue s'il en manque un. Un fichier que la compression agrandirait est envoyé et compté tel quel. Jusque-là, le service ne compressait rien, et la CI mesurait un gzip que personne ne recevait. Les plafonds ne changent pas.

| Écran, sur les mêmes fichiers | Envoyé avant, brut | Mesuré avant, en gzip | Envoyé et mesuré, en Brotli | Plafond |
| --- | --- | --- | --- | --- |
| Bibliothèque | 384,9 Ko | 119,0 Ko | 103,0 Ko | 150 Ko |
| Éditeur, sans l'éditeur de texte | 497,4 Ko | 159,9 Ko | 139,2 Ko | 350 Ko |

Le Brotli pèse 13 % de moins que le gzip : l'écart avec l'ancienne mesure est un changement d'unité, pas un allègement.

La construction ne garde des messages de React Aria que le français, et l'anglais, son repli : sans lui, une page qui contient une liste reste vide dans un navigateur réglé sur une autre langue. Le gain est nul sur les écrans actuels, qui n'emploient encore aucun composant à messages ; il est de 3,5 Ko sur l'ensemble des pages d'essai, qui les emploient.
