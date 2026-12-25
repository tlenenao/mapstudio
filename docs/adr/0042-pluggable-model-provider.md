# ADR-42 · Fournisseur de modèle interchangeable, simulé par défaut

- **Statut** : acceptée, remplace [ADR-33](0033-internal-model-server.md).
- **Contexte** : le développement du lot 2 ne peut pas compter sur un serveur de modèle interne : il n'y en a pas.
- **Décision** : la passerelle parle l'API de chat d'OpenAI avec sortie JSON Schema. La configuration désigne l'un des quatre fournisseurs : réponses simulées, retenues par défaut ; Mistral en plan gratuit, pour évaluer ; Ollama, sur le poste ; un fournisseur de production, une fois approuvé.
- **Conséquences** : la phase 6 se passe de GPU. Le plan gratuit ne reçoit que des données ouvertes ou fictives : avec lui, la passerelle ne démarre que sur un portail de test. Un fournisseur de production peut être un serveur interne, à une adresse privée. Seules les adresses locales au lien (169.254.0.0/16 et fe80::/10) sont refusées : aucun modèle n'y répond, et certains hébergeurs y exposent les secrets du serveur.
- **Écartées** : attendre le serveur interne ; plans gratuits dont le lieu d'hébergement n'est pas admis.
