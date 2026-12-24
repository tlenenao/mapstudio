# ADR-19 · Plan unique découpé en phases

- **Statut** : acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (plus d'arrêt en fin de phase).
- **Contexte** : les lots 1 et 2 doivent suivre une même trajectoire, avec des jalons vérifiables.
- **Décision** : un seul plan maître va de la phase 0 (socle et spikes) aux phases 1 à 5 (lot 1), puis à la phase 6 (lot 2). Le plan détaillé d'une phase s'écrit juste avant elle, en tenant compte des résultats de la précédente.
- **Conséquences** : chaque phase a un critère de sortie. L'assistant est livré derrière un interrupteur coupé par défaut, et le lot 1 est complet sans lui.
- **Écartées** : planifier le lot 1 seul ; liste de tâches sans jalon.
