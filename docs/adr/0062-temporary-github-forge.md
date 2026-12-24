# ADR-62 · GitHub temporaire, puis forge interne

- **Statut** : acceptée, amende [ADR-24](0024-internal-source-code.md) et [ADR-41](0041-reliable-performance-budgets.md) ; amendée par [ADR-67](0067-autonomous-execution.md) (images, validation).
- **Contexte** : le développement doit démarrer vite, avec une CI complète et sans infrastructure propre.
- **Décision** : le dépôt commence en public sur GitHub, sans licence, avec GitHub Actions et GHCR. Il devient ensuite privé, puis migre vers Gitea ; la copie GitHub est alors supprimée.
- **Conséquences** :
  - Aucune information privée n'entre dans le dépôt ; `CLAUDE.md` l'énonce et la CI le contrôle.
  - Sans licence, le code se lit mais ne peut être réutilisé.
  - Sur exécuteurs hébergés, les budgets de fluidité informent sans bloquer ; [ADR-41](0041-reliable-performance-budgets.md) reprend effet avec l'exécuteur réservé.
  - Les workflows restent portables vers Gitea Actions. Jusqu'à la migration, la production doit pouvoir tirer ses images de GHCR.
- **Écartées** : Gitea dès le premier jour ; dépôt public sous licence.
