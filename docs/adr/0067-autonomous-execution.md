# ADR-67 · Exécution autonome jusqu'à la livraison (amende ADR-21, ADR-22, ADR-62 et ADR-65)

- **Statut** : acceptée, décidée par le responsable du projet au lancement ; amende [ADR-19](0019-single-phased-plan.md), [ADR-20](0020-disposable-spikes.md), [ADR-21](0021-recorded-portal-responses.md), [ADR-22](0022-human-review-per-phase.md), [ADR-62](0062-temporary-github-forge.md) et [ADR-65](0065-ci-green-before-merge.md).
- **Contexte** : le plan prévoyait un arrêt humain à chaque fin de phase et après trois échecs de CI sur la même cause.
- **Décision** :
  - Les phases s'enchaînent sans arrêt. Les captures sont approuvées provisoirement par l'orchestrateur et listées pour une validation humaine finale. Chaque phase est étiquetée sur une branche principale verte, avec un bilan.
  - Un spike contraire à une décision, ou trois échecs sur la même cause, ne bloquent pas le chantier : l'alternative la plus proche de la spécification est retenue dans une nouvelle ADR, la tâche bloquée est mise de côté et signalée. Aucun test n'est désactivé.
  - Ce qui dépend du Portal cible est développé contre un serveur OAuth simulé et marqué « non vérifié » jusqu'à la recette.
  - Seules des données du portail d'exemple de l'éditeur et des données synthétiques sont versionnées. Un portail tiers ouvert ne sert qu'au contrôle nocturne anonyme.
  - Les images ne sont poussées dans le registre que si leur visibilité privée est vérifiée.
  - Le fournisseur Mistral est utilisé si le secret `MISTRAL_API_KEY` existe et fonctionne ; sinon le fournisseur simulé, et le taux d'actions conformes reste déclaré non mesuré.
- **Conséquences** : une correction visuelle demandée à la fin peut toucher plusieurs phases. Les critères qui exigent une personne (imprimeur, pilote, audit, mise en service) restent ouverts et ne sont jamais déclarés atteints.
