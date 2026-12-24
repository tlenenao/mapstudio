# ADR-29 · PostgreSQL dans son propre conteneur

- **Statut** : acceptée.
- **Contexte** : MapStudio a besoin d'une base et d'une file de travaux, sans dépendre des autres bases de l'organisation.
- **Décision** : la composition Docker comprend une instance PostgreSQL réservée à MapStudio.
- **Conséquences** : pg-boss y gère la file de travaux, donc pas de Redis ; les sauvegardes passent par `pg_dump`.
