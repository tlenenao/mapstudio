# ADR-60 · Travaux longs sur le serveur avec jeton délégué

- **Statut** : acceptée, amende [ADR-02](0002-browser-side-data-access.md) ; amendée par [ADR-68](0068-line-breaks-without-browser.md) (coupures de ligne) et [ADR-70](0070-separate-job-authorization.md) (autorisation propre à chaque travail ; remplace la délégation du jeton par le navigateur et le jeton de rafraîchissement joint aux seuls travaux longs).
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

## Résultat du spike S8 (2026-12-24)

**Tout est simulé** : serveur OAuth écrit d'après la documentation d'Esri, temps accéléré, base SQLite. Aucun Portal réel n'a été contacté.

**Question** : un travail de 2 h aboutit-il navigateur fermé, en laissant intacte la session du navigateur ?

**Verdict** : oui en simulation, **avec une autorisation propre au travail**. Avec le jeton du navigateur, prévu ici, seulement sous conditions. La décision change donc : voir [ADR-70](0070-separate-job-authorization.md).

La documentation se contredit sur le renouvellement du jeton de rafraîchissement à chaque usage. Plusieurs comportements ont donc été simulés.

| Travail de 120 étapes d'une minute | Jeton du navigateur | Autorisation propre |
| --- | --- | --- |
| Jeton jamais renouvelé | réussi, session intacte | réussi, session intacte |
| Renouvelé, l'ancien reste valable | réussi, session intacte | réussi, session intacte |
| Renouvelé, l'ancien est refusé | échec à 26 étapes | réussi, session intacte |
| Renouvelé, réemploi de l'ancien sanctionné | échec, session perdue | réussi, session intacte |
| L'auteur se déconnecte à 40 min | échec | réussi |

Chaque essai avec autorisation propre a révoqué le jeton du travail à la fin. Ne jamais le révoquer, comme ADR-70 le maintient, n'a donc pas été essayé tel quel.

Avec le jeton d'accès seul, le travail échoue après 31 étapes ; un travail de 20 minutes aboutit. Avec un vrai navigateur fermé pendant le travail et une autorisation propre, sans renouvellement du jeton, 115 étapes sur 115 aboutissent.

| Incident simulé, autorisation propre | Résultat |
| --- | --- |
| Service arrêté à 45 min, relancé à 50 | repris ; 110 étapes sur 110, mais 118 sur 120 : la limite de 2 h compte l'interruption |
| Erreurs HTTP 500 pendant 8 min ; 60 min | travail terminé ; arrêt à 85 min |
| Compte désactivé à 60 min | arrêt à l'étape suivante |
| Horloge du service décalée de 10 min | sans effet |

**Règles** :

- Le jeton est chiffré avec un identifiant de travail lié au chiffré : il ne peut pas servir à un autre travail.
- Un seul rafraîchissement à la fois par travail. Le verrou d'essai ne vaut que pour un processus : avec plusieurs instances du service, il va en base.
- Une panne passagère est retentée ; un refus du Portal arrête le travail et détruit le jeton.
- Le contrôle d'absence de jeton dans la base et les journaux comporte un témoin positif, qui prouve que la recherche fonctionne.

**À vérifier sur le Portal réel** : tout ce qui précède, avec d'abord la liste d'[ADR-70](0070-separate-job-authorization.md) ; le délai de prise en compte d'un compte désactivé ; l'accès aux serveurs fédérés ; l'en-tête `Referer`, sans lequel le travail échoue en simulation si les jetons sont liés à un référent.

**Non essayé** : PostgreSQL, plusieurs instances du service, impression des cartes, travail de 2 h en temps réel.
