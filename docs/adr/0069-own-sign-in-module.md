# ADR-69 · Module de connexion propre à MapStudio (précise ADR-15)

- **Statut** : acceptée, issue du spike S5, simulé ; précise [ADR-15](0015-token-storage.md).
- **Contexte** : le SDK sait se connecter seul, par son OAuth intégré. Le spike S5 l'a comparé à un module maison, avec un navigateur et le SDK 5.2.13 réels, mais **contre un serveur OAuth simulé ; aucun Portal réel n'a été contacté**.

| Situation simulée | OAuth intégré au SDK | Module maison, `registerToken` seul | Module maison et deux gardes |
| --- | --- | --- | --- |
| Une réponse HTTP 500 au rafraîchissement | session révoquée et redirection | repris | repris |
| Rafraîchissement refusé | redirection immédiate | erreur sur la couche | déconnexion signalée, page conservée |
| Jeton mort plus tôt que prévu, couche | erreur, sans reprise | erreur, sans reprise | repris |
| Jeton mort plus tôt que prévu, requête au portail | session révoquée et redirection | fenêtre identifiant et mot de passe du SDK | repris |

Une redirection non voulue fait quitter l'éditeur : un travail non enregistré serait perdu. L'OAuth intégré écrit aussi le jeton de rafraîchissement en localStorage si le portail simulé renvoie « rester connecté », ce qu'[ADR-15](0015-token-storage.md) écarte.

- **Décision** :
  - `packages/auth` porte la connexion : PKCE, échange du code, stockage, rafraîchissement unique et anticipé, déconnexion. Il n'importe pas `@arcgis/core`. L'OAuth intégré au SDK n'est jamais activé.
  - `packages/map`, seul à importer `@arcgis/core`, inscrit chaque nouveau jeton par `IdentityManager.registerToken` et porte les deux gardes, installées avant la première requête du SDK :
    1. un intercepteur de requêtes attend un jeton frais, demandé à `auth`, avant chaque appel au Portal et aux couches ;
    2. `IdentityManager.generateToken` et `IdentityManager.signIn` sont remplacés : ils demandent un rafraîchissement à `auth` puis rejouent une fois, au lieu d'échouer ou d'ouvrir la fenêtre du SDK.
  - `auth` distingue la panne passagère, retentée, du refus, qui déconnecte. Dans les deux cas, la page et le travail en cours restent en place.
- **Conséquences** :
  - Ces méthodes sont publiques, mais **Esri ne documente pas leur remplacement**. Il est recontrôlé à chaque montée de version du SDK ([ADR-38](0038-pinned-versions.md)), par des tests qui rejouent les quatre situations du tableau.
  - Les gardes ne couvrent que les requêtes du SDK. `packages/data` demande lui-même un jeton frais à `auth` ; ce chemin n'a pas été essayé.
  - La frontière d'[ADR-01](0001-standalone-front-end.md) est inchangée.
- **À vérifier sur le Portal réel** : la forme exacte d'un refus de rafraîchissement et des erreurs de jeton, dont dépend le tri entre panne et refus ; l'échange du jeton du Portal contre un jeton de serveur fédéré ; les deux gardes avec une carte affichée, ses tâches de fond et l'impression ; une authentification externe ou intégrée au poste.
- **Écartées** : OAuth intégré au SDK ; `registerToken` sans garde.
