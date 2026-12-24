# ADR-28 · Moteur graphique SVG sur modules d3

- **Statut** : acceptée.
- **Contexte** : les graphiques doivent être vectoriels, stables d'un rendu à l'autre et légers.
- **Décision** : chaque visualisation est un composant maison qui rend un SVG déterministe. Il s'appuie sur les modules d3 d'échelles, de formes, de hiérarchies et de Sankey ; `Intl` formate les nombres en français.
- **Conséquences** : le poids tombe à 60 Ko environ, contre 400 Ko ; la typographie et l'impression sont entièrement maîtrisées ; les captures sont stables. En échange, chaque forme est à développer.
- **Écartées** : ECharts 6 ; mélange des deux.
