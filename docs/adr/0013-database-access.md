# ADR-13 · Accès à la base avec Kysely

- **Statut** : acceptée.
- **Contexte** : il fallait choisir la couche d'accès à PostgreSQL, où les définitions sont stockées en JSONB.
- **Décision** : Kysely fournit du SQL typé et l'accès direct au JSONB. Les migrations sont versionnées et réversibles.
- **Conséquences** : chaque migration est livrée avec son retour arrière, nécessaire au redéploiement de la version précédente.
- **Écartées** : Drizzle ; Prisma.
