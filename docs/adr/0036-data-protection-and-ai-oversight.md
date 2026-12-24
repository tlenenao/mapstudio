# ADR-36 · Protection des données et contrôle de l'assistant

- **Statut** : acceptée, prise par défaut.
- **Contexte** : l'identité visuelle, les données personnelles et l'assistant demandent des règles communes à tout déploiement.
- **Décision** : l'identité visuelle est celle de l'organisation, fournie au déploiement. Les données personnelles sont réduites au strict nécessaire. L'assistant se présente comme tel. L'hébergement est interne et le fournisseur de modèle de production est approuvé avant activation ([ADR-42](0042-pluggable-model-provider.md)).
- **Conséquences** : une revue de protection des données et une revue de sécurité précèdent la mise en service ; toute proposition de l'assistant est signée comme telle, et l'auteur la relit avant d'exporter.
