# ADR-41 · Mesure fiable des budgets de fluidité

- **Statut** : acceptée, prise par défaut ; amendée par [ADR-62](0062-temporary-github-forge.md) tant que la CI est hébergée ; spike S6 : critères de mesure précisés.
- **Contexte** : la fiabilité des mesures de fluidité en CI restait à garantir.
- **Décision** : un exécuteur réservé joue les scénarios chronométrés, seul, avec un processeur ralenti quatre fois. La valeur retenue est la médiane de 5 passages.
- **Conséquences** : le build échoue si cette médiane dépasse 120 % du budget ; les exécuteurs partagés se limitent aux tests fonctionnels.

## Résultat du spike S6 (2026-12-24)

**Question** : comment mesurer la fluidité de l'éditeur sans se tromper ?

**Verdict** : la mesure du glisser a donné le même résultat sur deux machines de CI hébergées. Celle des gestes qui redessinent une carte n'est pas exploitable sans carte graphique. Résultats de l'éditeur : [ADR-71](0071-live-maps-in-editor.md).

| Déplacer un bloc, cartes vivantes | Normal | Ralenti exprès, 50 ms par mouvement |
| --- | --- | --- |
| Images/s | 60 | 30,5 |
| Images de 25 ms ou plus | 0 % | 48 % |
| INP du geste | 24 ms | 72 ms |

**Règles** :

- **60 images/s se juge par comparaison** : même cadence qu'une page vide mesurée sur la même machine, et part des images de 25 ms ou plus, soit au moins une image manquée. Le spike exigeait 0 %.
- **La part au-dessus de 16,7 ms n'est pas utilisée** : une page vide en compte déjà 21 à 44 %, car une image dure 16,67 ms.
- **Le glisser a sa propre mesure, distincte de l'INP.** L'INP ignore les mouvements continus : à 30,5 images/s, il reste à 72 ms, bien sous les 200 ms.
- **Un témoin ralenti exprès reste dans la suite.** S'il n'est pas détecté, la mesure ne vaut rien.
- **La machine qui juge les gestes de carte a une carte graphique.** Sans elle, ces gestes sont mesurés pour information.

**À fixer** :

- la part tolérée d'images de 25 ms ou plus, car une marge de 120 % ne s'applique pas à un budget de 0 % ;
- l'écart de cadence admis avec la page vide ;
- le seuil à partir duquel le témoin ralenti est jugé détecté.

**Non vérifié** : le poste type ; la marge au-delà de 60 images/s, plafond de la machine de CI ; les images réellement affichées, car la mesure suit le rythme du fil principal ; l'effet du ralentissement sur les tâches de fond et le processus graphique, qu'il ne touche pas.
