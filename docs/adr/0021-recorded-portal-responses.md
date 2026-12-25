# ADR-21 · Réponses enregistrées et contrôle nocturne anonyme

- **Statut** : acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (données versionnées, recette du Portal cible).
- **Contexte** : aucun test ne doit dépendre du Portal cible.
- **Décision** : la CI rejoue des réponses REST enregistrées. Chaque nuit, un contrôle anonyme en lecture seule interroge un portail tiers ouvert en ArcGIS Enterprise 11.5 ; le portail d'exemple de l'éditeur, dans la même version, le complète.
- **Conséquences** :
  - L'accès anonyme ne couvre ni l'authentification ni les droits : la CI utilise un serveur OAuth simulé, et une recette manuelle se fait sur le Portal cible.
  - Le contrôle nocturne ne bloque jamais. Son volume est limité et ses requêtes s'identifient par leur en-tête.
  - Chaque nuit aussi, `scripts/nightly-public.mjs` calcule quelques chiffres avec le code de l'application sur des couches publiques, et les recalcule à partir de leurs lignes.
  - La licence de toute donnée enregistrée est vérifiée. Si le portail tiers change, les enregistrements font foi.
- **Écartées** : Portal réservé aux tests ; données synthétiques uniquement.
