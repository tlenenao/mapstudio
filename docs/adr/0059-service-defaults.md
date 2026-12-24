# ADR-59 · Valeurs par défaut du service

- **Statut** : acceptée, prise par défaut.
- **Contexte** : plusieurs règles de vie du service restaient sans réponse.
- **Décision** :
  - Prise en main : visite guidée, aide contextuelle, exemples et guide court.
  - Corbeille de 30 jours ; l'administrateur peut transférer des contenus à une autre personne.
  - Exports gardés 90 jours, sans limite s'ils appartiennent à une édition figée.
  - Attributions des fonds et des couches ajoutées d'office et non supprimables.
  - Couche sans date de modification : son empreinte combine nombre d'entités et date la plus récente.
  - Deux impressions ArcGIS simultanées par personne, quatre au total.
  - Exports et partages consignés dans un journal d'audit.
  - Paramètres d'URL du widget d'entrée validés par schéma, champs et valeurs de filtre compris.
- **Conséquences** : chacune de ces valeurs peut être revue par une nouvelle ADR sans toucher aux autres.
