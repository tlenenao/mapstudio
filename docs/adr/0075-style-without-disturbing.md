# ADR-75 · Appliquer un style sans gêner

- **Statut** : acceptée, précise [ADR-71](0071-live-maps-in-editor.md) ; mesure sur le poste type à faire.
- **Contexte** : ADR-71 pose une règle sans l'avoir essayée : un style change d'abord les blocs, puis les cartes quand la personne ne fait plus rien. Le délai de calme de 150 ms ne suffit pas : dix palettes essayées en deux secondes ont redessiné la carte quatre fois.
- **Décision** :
  - **La règle d'ADR-71 est gardée, avec deux cartes vivantes.** Le délai de calme reste de 150 ms pour les autres gestes.
  - **Après un choix de style appliqué tout de suite, les cartes attendent 300 ms.** Un choix suivant fait repartir l'attente : la carte n'est dessinée que pour le dernier.
  - **Sans nouvelle statistique** (palette, opacité, contour, limite posée à la main), le style et son dessin partent dans le même patch, tout de suite.
  - **Avec une statistique** (champ, méthode, nombre de classes), le réglage montre le choix, et le patch vient avec la réponse. Un second choix, une annulation ou la fermeture arrête le calcul. Un échec laisse le style d'avant et dit pourquoi.
  - **« Actualiser » relit le serveur** : les statistiques gardées sont d'abord oubliées. Les mêmes valeurs ne font aucun pas d'annulation.
  - **Un style rouvert garde ses limites** quand la palette change : elles sont relues dans le dessin enregistré. Si le dessin ne suffit pas (catégories, dégradé autour d'un centre), la statistique est demandée.
- **Conséquences** :
  - Sans ralentir le processeur, la carte suit un choix isolé en 0,4 s environ, au lieu de 0,2 s. La cible est de 0,5 s.
  - Chaque palette essayée reste un pas d'annulation.
  - Des essais espacés de plus de 300 ms redessinent la carte à chaque fois.
- **Écartées** : allonger le délai de calme pour tous les gestes, ce qui retarderait aussi les filtres et les données ; une seule carte vivante, inutile au vu des mesures.

## Mesures (2026-12-25)

Machine de développement partagée, dessin logiciel de WebGL, deux cartes vivantes, services simulés. Trois passages.

| Mesure | Résultat |
| --- | --- |
| Palette puis glisser aussitôt, processeur ralenti quatre fois | 60, 55 et 60 images/s ; INP de 48, 48 et 40 ms ; aucun dessin de carte avant le relâchement |
| Dix palettes en deux secondes, processeur ralenti quatre fois | un dessin de carte, dix pas d'annulation ; INP de 40, 48 et 120 ms |
| Du choix au nouveau dessin, sans ralentir | 361 à 398 ms sur 15 changements |

**Non vérifié** : le poste type et toute machine avec carte graphique (mesure humaine) ; la machine de CI ; des services réels ; la page complète de l'éditeur, car la définition ne peut pas encore contenir le style d'une couche. Les essais utilisent une page réduite. Un geste commencé pendant que la carte se dessine n'est pas mesuré non plus.
