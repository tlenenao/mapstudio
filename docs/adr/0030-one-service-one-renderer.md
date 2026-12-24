# ADR-30 · Un service Node et un conteneur de rendu

- **Statut** : acceptée, précisée par [ADR-39](0039-tokenless-gateway.md).
- **Contexte** : la pile doit rester légère à exploiter, et le rendu doit être isolé.
- **Décision** : un unique service Fastify réunit l'API, la file de travaux et la passerelle vers le modèle. Un conteneur distinct héberge Chromium, pdf-lib et Ghostscript.
- **Conséquences** : avec PostgreSQL, trois conteneurs tournent derrière le proxy ; en sortie, le rendu ne peut joindre que le service.
