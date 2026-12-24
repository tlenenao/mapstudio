# ADR-60 · Travaux longs sur le serveur avec jeton délégué

- **Statut** : acceptée, amende [ADR-02](0002-browser-side-data-access.md) ; amendée par [ADR-68](0068-line-breaks-without-browser.md) (coupures de ligne).
- **Contexte** : les travaux volumineux ne doivent pas immobiliser le navigateur de leur auteur.
- **Décision** :
  - L'auteur lance le travail, puis peut fermer son navigateur. Celui-ci transmet un plan de travail sans jeton (définition, entités, modèles d'impression) et délègue séparément le jeton au module de génération du service.
  - Ce module lit les couches et imprime les cartes. Le service de rendu ne reçoit que le document calculé et les cartes, jamais le jeton.
  - Sont concernés les atlas, les séries et les exports multipages ou A3. Rien ne démarre sans action de l'auteur ; édition et actualisation restent dans le navigateur.
  - L'auteur donne son accord explicite, pour 2 h au plus et un travail à la fois. Le jeton de rafraîchissement n'est joint que si le travail dépasse la vie du jeton d'accès.
  - Le jeton est chiffré en base, sa clé étant gardée ailleurs. Il est détruit dès que le travail se termine, échoue, est annulé ou expire, et n'apparaît dans aucun journal.
  - Il n'est jamais révoqué auprès du Portal, car la session du navigateur tomberait. Un refus d'accès du Portal arrête le travail.
- **Conséquences** : des tests prouvent la destruction du jeton et son absence des journaux et du rendu ; le spike S8 vérifie durée de vie et rafraîchissement ; une revue de sécurité est requise.
- **Écartées** : tout générer dans le navigateur ; se limiter à des cartes SVG, sans jeton ; compte de service.
