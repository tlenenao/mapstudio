# ADR-15 · Jeton en mémoire et sessionStorage

- **Statut** : acceptée.
- **Contexte** : la session doit survivre à un rechargement de page sans laisser de jeton durable dans le navigateur.
- **Décision** : le jeton d'accès reste en mémoire. Le jeton de rafraîchissement va en sessionStorage et disparaît à la déconnexion ou à la fermeture de l'onglet.
- **Conséquences** : un rechargement reconnecte sans interaction, un nouvel onglet demande une connexion ; une politique de sécurité du contenu stricte protège contre l'injection de script. Le spike S5 vérifie l'ensemble.
- **Écartées** : mémoire uniquement ; localStorage.
