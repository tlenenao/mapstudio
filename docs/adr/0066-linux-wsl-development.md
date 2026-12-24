# ADR-66 · Développement sous WSL 2 (remplace ADR-61)

- **Statut** : acceptée, décidée par le responsable du projet au lancement ; remplace [ADR-61](0061-native-windows-development.md) ; amende [ADR-64](0064-parallel-lanes.md).
- **Contexte** : ADR-61 prévoyait un poste Windows natif sans Docker et écartait WSL 2. Le poste réel est un Linux sous WSL 2, partagé avec un autre projet prioritaire.
- **Décision** : le développement se fait sous WSL 2. Pas de dossier d'outils portables, de script d'amorçage PowerShell ni de binaires Windows. Node et pnpm sont figés dans le dépôt et installés par utilisateur. PostgreSQL tourne en local dans un conteneur, à la version de la production ; service, rendu et front sont des processus natifs.
- **Conservé d'ADR-61** : scripts en Node, fins de ligne LF, versions partagées avec les images, images construites et testées par la CI, captures de référence produites par la CI seule.
- **Conséquences** : les fidélités propres à Windows (S4 : Edge et Chrome) se vérifient sur un exécuteur Windows hébergé. Les ressources locales sont plafonnées par le quota accordé par le projet prioritaire, en plus de la formule d'ADR-64.
