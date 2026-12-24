# ADR-16 · Origine dédiée derrière un proxy inverse

- **Statut** : acceptée ; complétée après les spikes S5 et S8, simulés.
- **Contexte** : il fallait décider si MapStudio partage l'adresse du Portal ou dispose de la sienne.
- **Décision** : MapStudio a son propre sous-domaine, servi par un proxy inverse devant les conteneurs. Rien n'est déployé dans le serveur web du Portal.
- **Conséquences** : cette origine est à déclarer dans les origines autorisées du Portal et dans l'URI de redirection OAuth ; le proxy gère TLS ; le Portal et MapStudio évoluent séparément. L'adresse est un réglage de déploiement.
- **Écartées** : chemin sous l'adresse du Portal ; proxy frontal partagé.

## Résultat des spikes S5 et S8 (2026-12-24)

**Tout est simulé** : aucun Portal réel n'a été contacté et aucun proxy inverse n'a été essayé. Ce qui vient de la documentation d'Esri est signalé.

**Règles** :

- L'application déclare **deux URI de redirection** : l'une pour la connexion ([ADR-15](0015-token-storage.md)), l'autre pour l'autorisation des travaux longs, qui revient au service ([ADR-70](0070-separate-job-authorization.md)). Chacune est enregistrée à l'identique.
- Selon la documentation, un Portal accepte toutes les origines tant qu'aucune n'est déclarée, puis seulement celles de sa liste. Si la liste n'est pas vide, l'origine de MapStudio doit y figurer.
- Un proxy placé devant le Portal n'ajoute pas ses propres en-têtes CORS : d'après la documentation, ils peuvent bloquer les requêtes.
- Ni le proxy de MapStudio ni le service ne gardent la chaîne de requête des deux adresses de redirection, dans les journaux comme dans les messages d'erreur. Le code d'autorisation y passe ; il est à usage unique et lié à PKCE, mais n'a rien à faire dans un journal.
- Les pages de retour sont servies avec `Cache-Control: no-store` et `Referrer-Policy: no-referrer`.

**Jetons dans les adresses** : le SDK place ses jetons dans l'URL des requêtes GET. En simulation, ils arrivent ainsi dans les journaux du portail et du serveur ArcGIS, hors de portée de MapStudio. Avec `esriConfig.request.maxUrlLength = 1`, réglé dans `packages/map`, les requêtes de la couche d'essai passent en POST et aucun jeton ne reste dans leurs URL. **L'effet sur le cache et les tuiles n'est pas mesuré** : le mesurer avant d'adopter ce réglage.

**À vérifier sur le Portal réel** : l'enregistrement des deux URI pour une même application ; la liste des origines autorisées ; les en-têtes CORS à travers les proxys en place ; ce que les journaux conservent ; le passage en POST avec de vraies couches, tuiles et impressions.
