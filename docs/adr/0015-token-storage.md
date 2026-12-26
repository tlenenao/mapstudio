# ADR-15 · Jeton en mémoire et sessionStorage

- **Statut** : acceptée, précisée par [ADR-69](0069-own-sign-in-module.md) (module de connexion) ; spike S5, simulé : connexion fonctionnelle, jeton de rafraîchissement lisible par un script injecté.
- **Contexte** : la session doit survivre à un rechargement de page sans laisser de jeton durable dans le navigateur.
- **Décision** : le jeton d'accès reste en mémoire. Le jeton de rafraîchissement va en sessionStorage et disparaît à la déconnexion ou à la fermeture de l'onglet.
- **Conséquences** : un rechargement reconnecte sans interaction, un nouvel onglet demande une connexion ; une politique de sécurité du contenu stricte protège contre l'injection de script. Le spike S5 vérifie l'ensemble.
- **Écartées** : mémoire uniquement ; localStorage.
- **Portée** : cette décision vise le jeton. localStorage ne sert qu'au brouillon d'une page qui se ferme avant la fin de son écriture dans IndexedDB ; il ne contient aucun jeton et disparaît à la reprise du brouillon.

## Résultat du spike S5 (2026-12-24)

**Tout est simulé** : le navigateur et le SDK 5.2.13 sont réels, le Portal est un serveur OAuth écrit d'après la documentation d'Esri. Aucun Portal réel n'a été contacté.

**Question** : la connexion PKCE, le rechargement et l'expiration fonctionnent-ils sans erreur, et sans jeton facile à lire par un script injecté ?

**Verdict** : le parcours fonctionne en simulation, avec le module d'[ADR-69](0069-own-sign-in-module.md). **Le second critère n'est pas atteint** : une ligne de script suffit à lire le jeton de rafraîchissement en sessionStorage. Le spike recommande la mémoire seule, à condition que le Portal réel reconnecte sans nouvelle saisie. La décision est gardée tant que ce n'est pas vérifié. **D'ici là, un jeton volé peut servir ailleurs jusqu'à 10 h**, si le Portal respecte la durée demandée : ce risque est à soumettre à la revue de sécurité, qui ne s'est pas encore prononcée.

| Situation simulée | sessionStorage (décision) | Mémoire seule (essayée) |
| --- | --- | --- |
| Rechargement | reconnecté | reconnecté sans saisie, par un aller-retour vers le portail |
| 3 h d'usage ; veille de 2 h | réussi ; réussi | réussi ; réussi |
| Jeton laissé dans les stockages | jeton de rafraîchissement | aucun |
| Script injecté qui reste actif | capte les jetons | capte les jetons |

La politique de sécurité du contenu est donc la défense principale ; le lieu de stockage limite seulement les dégâts. Dans l'essai, elle a bloqué le script en ligne, l'attribut `onerror` et l'envoi par `fetch` vers une origine non prévue. Elle n'a pas bloqué une fuite par changement d'adresse de la page.

**Règles** :

- La politique de sécurité du contenu est testée et part de celle de l'essai :
  - `default-src`, `base-uri`, `form-action` et `frame-ancestors` à `'none'` ;
  - scripts de l'origine ou signés par un nonce, plus `'wasm-unsafe-eval'` pour le SDK ;
  - `connect-src` et `img-src` limités à l'origine, au Portal et à ses serveurs, tirés de la configuration ; l'essai admettait aussi les images `data:` et `blob:` ;
  - polices de l'origine seulement ; l'essai admettait les styles en ligne et les Workers `blob:`, à resserrer si le SDK le permet.
- La lecture et l'écriture du jeton de rafraîchissement tiennent en un seul endroit de `packages/auth`. Changer de stockage ne touche rien d'autre.
- La connexion demande une durée courte pour le jeton de rafraîchissement : 10 h, par le paramètre `expiration`. Selon la documentation, le défaut est de 2 semaines.
- Toute fenêtre s'ouvre avec `noopener`. Sans lui, l'onglet ouvert reçoit une copie du jeton : en simulation, se déconnecter dans l'onglet copié déconnecte l'onglet d'origine et, si le portail renouvelle les jetons et refuse les anciens, au moins un des deux perd sa session. Un onglet dupliqué ou rouvert par le navigateur copie aussi sessionStorage : cas non essayé, à traiter dans `packages/auth`.
- PKCE emploie toujours `S256`, avec un `state` à usage unique. Pendant la redirection, le vérificateur et le `state` sont aussi en sessionStorage ; ils sont effacés au retour. Les pages sont servies avec `Referrer-Policy: no-referrer`.
- La déconnexion efface le jeton de rafraîchissement du navigateur et le révoque auprès du Portal, comme dans l'essai. « Jamais révoqué » ne vise que le jeton d'un travail long ([ADR-70](0070-separate-job-authorization.md)).
- L'écran de déconnexion signale que la session du Portal peut rester ouverte : en simulation, la reconnexion se fait alors sans saisie, ce qui compte sur un poste partagé.

**Question ouverte** : faut-il tout garder en mémoire ? Seulement si le Portal réel reconnecte sans nouvelle saisie au rechargement. Ce changement demanderait une nouvelle ADR.

**À vérifier sur le Portal réel** : cette reconnexion sans saisie, y compris avec une authentification externe ou intégrée au poste ; la durée accordée au jeton de rafraîchissement ; son renouvellement ou non à chaque usage, sur lequel la documentation se contredit ; l'effet d'une déconnexion du Portal sur les jetons.

**Non essayé** : Edge, Firefox et Safari ; une carte affichée ; le proxy inverse.
