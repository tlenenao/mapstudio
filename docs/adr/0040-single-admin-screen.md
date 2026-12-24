# ADR-40 · Administration en un écran à onglets

- **Statut** : acceptée, prise par défaut.
- **Contexte** : le contenu et la forme de l'administration restaient implicites.
- **Décision** : un écran unique regroupe catalogue d'indicateurs, politiques de style, charte, habillages et quotas, avec des formulaires issus des schémas Zod. Les gabarits et les trois habillages fixes restent des fichiers du dépôt, validés par capture.
- **Conséquences** : l'application compte quatre écrans : bibliothèque, éditeur, administration et rendu. Quotas par défaut et par personne, réglables : chaque jour 30 exports, 3 séries de 30 entités et 200 appels au modèle ; 2 Go de stockage.
