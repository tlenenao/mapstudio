# ADR-17 · Mesures de fluidité anonymes

- **Statut** : acceptée.
- **Contexte** : les budgets de fluidité doivent être suivis en production, pas seulement en CI.
- **Décision** : le navigateur relève les temps de chargement et de réactivité, puis les transmet à l'API sans identifiant ni contenu. La supervision n'en garde que des agrégats.
- **Conséquences** : un tableau de bord compare la production aux budgets ; les interactions les plus lentes sont revues chaque mois.
- **Écartées** : ne rien mesurer en production ; service de mesure tiers.
