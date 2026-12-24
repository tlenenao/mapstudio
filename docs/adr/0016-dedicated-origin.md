# ADR-16 · Origine dédiée derrière un proxy inverse

- **Statut** : acceptée.
- **Contexte** : il fallait décider si MapStudio partage l'adresse du Portal ou dispose de la sienne.
- **Décision** : MapStudio a son propre sous-domaine, servi par un proxy inverse devant les conteneurs. Rien n'est déployé dans le serveur web du Portal.
- **Conséquences** : cette origine est à déclarer dans les origines autorisées du Portal et dans l'URI de redirection OAuth ; le proxy gère TLS ; le Portal et MapStudio évoluent séparément. L'adresse est un réglage de déploiement.
- **Écartées** : chemin sous l'adresse du Portal ; proxy frontal partagé.
