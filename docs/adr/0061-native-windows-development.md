# ADR-61 · Développement natif sous Windows, sans Docker

- **Statut** : remplacée par [ADR-66](0066-linux-wsl-development.md).
- **Contexte** : le poste de développement était supposé être un Windows sans Docker, alors que la production utilise Docker Compose.
- **Décision** : toute la pile devait tourner nativement sous Windows, et l'exécuteur de CI, doté de Docker, construire, démarrer et tester les images.
- **Conséquences** : scripts en Node uniquement ; captures de référence et validation des conteneurs réservées à la CI ; versions communes au poste et aux images ; faute de bac à sable, permissions de l'agent de code restreintes au projet.
- **Écartées** : Docker Desktop ; WSL 2.
