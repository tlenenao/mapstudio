# Essais sur un vrai Portal

MapStudio n'a été essayé qu'avec un Portal simulé et des couches publiques, lues sans connexion. Dix services d'impression publics, dont trois en 11.5, ont imprimé ses cartes ([résultats](handoff.md#ce-que-de-vrais-services-dimpression-ont-montré)). Aucune connexion, aucune couche protégée et aucune impression avec le jeton d'une personne n'a été essayée pour de vrai. Cette liste réunit ce que seul un vrai Portal peut trancher. Chaque ligne a une case : une personne la coche après l'avoir vu, jamais un programme.

**Ne jamais envoyer de mot de passe, de secret d'application, de code ni de jeton.** L'identifiant de l'application n'est pas un secret. Les réponses du script contiennent des adresses de serveurs : ne pas les publier.

## 1. Préparer (10 minutes, avec la personne qui administre le Portal)

1. Dans le Portal, ajouter un élément « Application », puis l'enregistrer pour un navigateur. Copier son identifiant, pas son secret.
2. Lui donner deux adresses de redirection. Si MapStudio a déjà son adresse :
   - `https://mapstudio.example/auth/callback`
   - `https://mapstudio.example/api/jobs/return`

   Pour essayer **avant toute installation**, celles du poste qui lance l'essai :
   - `http://127.0.0.1:21000/auth/callback`
   - `http://127.0.0.1:21000/api/jobs/return`
3. Choisir un compte d'essai, sans droit d'administration, une couche et une carte web qu'il peut lire.
4. Écrire les réglages dans un nouveau fichier `.env.portal`, que Git ignore, à la racine du dépôt (pour l'obtenir, voir la partie 2) :

   ```sh
   PORTAL_URL=https://portal.example/portal
   OAUTH_CLIENT_ID=identifiant-de-l-application
   # L'adresse de MapStudio, ou http://127.0.0.1:21000 avant l'installation.
   PUBLIC_URL=http://127.0.0.1:21000
   # Les serveurs fédérés, entre virgules : ils reçoivent le jeton de la personne.
   TRUSTED_URLS=https://server.example/arcgis
   # Facultatif. Les serveurs publics, qui ne reçoivent aucun jeton.
   PUBLIC_URLS=
   # Facultatif. Sans eux : la première carte web trouvée, sa première couche, et l'impression de l'organisation.
   LAYER_URL=https://server.example/arcgis/rest/services/Workshop/Repairs/FeatureServer/0
   WEB_MAP_ID=
   PRINT_URL=
   ```

`PORTAL_URL`, `OAUTH_CLIENT_ID`, `TRUSTED_URLS` et `PUBLIC_URLS` ont le même sens que dans [`deploy/.env.example`](../deploy/.env.example) : une fois bons ici, les y recopier.

`PUBLIC_URL` s'écrit sans dossier ni « / » à la fin, tout en minuscules. Une adresse va dans une seule des deux listes. Le script refuse ici ce que MapStudio refuserait au démarrage.

## 2. Lancer le contrôle (5 minutes)

Il faut un poste qui joint le Portal, sans rien y installer d'autre que Node :

1. **Le dépôt.** Sur sa page GitHub, « Code » puis « Download ZIP », et décompresser ; ou `git clone`, avec l'adresse que ce même bouton montre. Ouvrir un terminal dans ce dossier, celui qui contient `package.json`.
2. **Node**, à la version écrite dans le fichier `.nvmrc`, depuis [nodejs.org](https://nodejs.org/fr/download). `node --version` la montre. Une version plus ancienne s'arrête sur `Unknown file extension ".ts"` ou ne fait rien.
3. **Lancer** :

```sh
node --use-system-ca --env-file=.env.portal scripts/check-real-portal.mjs
```

`node: .env.portal: not found` : le fichier de réglages manque, ou le terminal n'est pas à la racine du dépôt. Le créer comme au point 4 de « Préparer » ; sous Windows, vérifier qu'il ne s'appelle pas `.env.portal.txt`.

Le script montre une adresse, deux fois. L'ouvrir dans un navigateur et se connecter avec le **même** compte d'essai. Avec `http://127.0.0.1:21000`, la suite se fait seule, si le navigateur est sur ce poste. Sinon, copier l'adresse entière où le navigateur est revenu, même sur une page d'erreur, et la coller dans le terminal : elle porte un code qui ne sert qu'une fois, aussitôt utilisé.

Il ne modifie rien dans le Portal, ne demande jamais de mot de passe, et n'affiche ni n'écrit aucun jeton. À la fin, il ferme les deux connexions qu'il a ouvertes. Il le fait aussi quand il est interrompu par Ctrl+C, quand le terminal se ferme ou quand le système l'arrête : lui laisser 20 secondes. Tué de force, il ne peut rien fermer.

**S'il dit qu'une connexion est peut-être restée ouverte**, elle finit seule, en 10 heures au plus. Pour ne pas attendre : dans le Portal, supprimer l'élément de l'application d'essai, puis en enregistrer une autre, qui aura un nouvel identifiant. Ne pas le faire si MapStudio se sert déjà de cette application. Ce remède n'a pas été essayé sur un vrai Portal.

| Mot | Sens |
| --- | --- |
| `ok` | Le Portal fait ce que MapStudio attend |
| `ÉCHEC` | À régler ; la ligne « Que faire » dit comment |
| `à savoir` | Une valeur à noter, qui ne bloque pas |
| `pas essayé` | Il manque un réglage ou l'étape d'avant : l'essai n'est pas complet |

**Quand MapStudio est déjà installé à `PUBLIC_URL`**, le bilan finit toujours par « L'essai n'est pas complet », même si tout va bien : le script ne peut pas essayer `/auth/callback`, que MapStudio efface aussitôt. Se connecter à MapStudio : si la bibliothèque s'ouvre, cette ligne est faite. Si c'est la seule ligne `pas essayé` et qu'il n'y a aucun `ÉCHEC`, l'essai est bon.

### Ce qu'il tranche

| Fait | Ligne du script | Résultat attendu | Sinon |
| --- | --- | --- | --- |
| [ ] | Portal | Il répond, à son adresse finale, avec un certificat reconnu | Rien d'autre ne peut marcher |
| [ ] | Origine | Les pages de MapStudio peuvent lire le Portal (CORS) | Déclarer l'origine de MapStudio, ou corriger le proxy |
| [ ] | Connexion 1 sur 2 | L'application et `/auth/callback` sont acceptées | Corriger l'enregistrement, à la lettre près |
| [ ] | Version | ArcGIS Enterprise 11.5 ou plus récent | Noter la version : elle n'a jamais été essayée |
| [ ] | Quota du compte | Une valeur, pour mémoire | Rien à faire |
| [ ] | Carte web | Elle se lit, et tous ses serveurs sont dans une liste | Compléter `TRUSTED_URLS` ou `PUBLIC_URLS` |
| [ ] | Couche | Elle se lit et compte ses lignes ; « statistiques oui » | Sans statistiques, MapStudio lit les lignes : plus lent, et refusé sur une grande couche |
| [ ] | Impression | Le service est là, avec le modèle `MAP_ONLY` et le format PDF | Les cartes ne s'exportent pas |
| [ ] | Connexion 2 sur 2 | `/api/jobs/return` est acceptée | Pas de travail long |
| [ ] | Durée d'un travail long | 130 minutes accordées, 120 au moins | Relever le plafond de l'organisation, ou laisser `JOBS_KEY` vide |
| [ ] | Deux connexions à la fois | Les deux se renouvellent | Un travail long couperait la session, ou l'inverse |
| [ ] | Révocation de la première | Elle ne fonctionne plus | La déconnexion ne ferme pas la session : le signaler |
| [ ] | La seconde après la révocation | Elle fonctionne toujours | Se déconnecter arrête un travail long : l'écran doit le dire ([ADR-70](adr/0070-separate-job-authorization.md)) |

À noter à la main, car le script ne le voit pas :

- [ ] À la seconde adresse, le Portal a-t-il redemandé le mot de passe ? A-t-il demandé un accord ? *Attendu : ni l'un ni l'autre, ou l'accord seul.*

Recommencer avec un compte qui se connecte autrement (SAML, OpenID Connect ou session Windows), s'il y en a.

## 3. Une fois MapStudio installé

```sh
node scripts/check-deployment.mjs https://mapstudio.example
docker compose -f deploy/compose.yaml logs --follow server
```

Garder le journal ouvert pendant ces essais. *Attendu partout : aucun jeton, code, nom de personne ni titre n'y paraît.*

### Session

| Fait | Geste | Résultat attendu |
| --- | --- | --- |
| [ ] | Ouvrir `https://mapstudio.example` et se connecter | La bibliothèque s'ouvre ; la barre d'adresse ne montre plus de code |
| [ ] | Recommencer, et refuser l'accord dans le Portal | Un message clair, et un bouton pour réessayer |
| [ ] | Ouvrir une infographie, laisser 35 minutes, puis la modifier | Elle s'enregistre, sans nouvelle connexion |
| [ ] | Dans un autre onglet, se déconnecter du Portal, attendre 35 minutes, puis modifier | Noter si la session tient. Sinon, la page reste ouverte et rien n'est perdu |
| [ ] | Dupliquer l'onglet | Le premier onglet reste connecté |
| [ ] | Retirer le compte d'essai d'un groupe à qui une infographie est partagée, attendre 5 minutes | Elle a disparu de sa bibliothèque |

### Données et cartes

| Fait | Geste | Résultat attendu |
| --- | --- | --- |
| [ ] | Dans « Gérer le catalogue », créer un indicateur sur une couche protégée | L'essai de lecture réussit |
| [ ] | Comparer son total à celui de la même couche dans le Portal, avec le même filtre | Les deux nombres sont égaux |
| [ ] | Même essai avec une couche publique d'un serveur de `PUBLIC_URLS` | Elle se lit ; l'onglet Réseau du navigateur ne montre aucun jeton vers ce serveur |
| [ ] | Ouvrir la même infographie avec un compte qui ne lit pas la couche | Le bloc dit que l'accès manque ; aucun chiffre |
| [ ] | Chercher une carte web dont le titre a un accent et une apostrophe | Elle est trouvée, avec sa vignette |
| [ ] | Insérer cette carte, changer son style, la déplacer | Elle se dessine ; aucune fenêtre de connexion ne s'ouvre |

### Impression

| Fait | Geste | Résultat attendu |
| --- | --- | --- |
| [ ] | Exporter une page A4 avec cette carte | Moins de 15 secondes ; la carte est la même qu'à l'écran : cadrage, couleurs, étiquettes et leur police. En Arial, la police demandée manque sur le serveur d'impression |
| [ ] | Exporter la page en A3 pour l'imprimeur | Moins de 60 secondes ; traits et textes nets |
| [ ] | Même export avec une couche protégée dans la carte | Elle est bien dans le PDF |
| [ ] | Arrêter le service d'impression, puis exporter | Un message qui dit que la carte n'a pas été faite ; jamais de page sans carte sans le dire |

Les huit types de style, chacun sur une carte à part ou à tour de rôle, exportés en PDF puis comparés à l'écran :

- [ ] une seule couleur ;
- [ ] catégories ;
- [ ] classes ;
- [ ] dégradé ;
- [ ] taille ;
- [ ] couleur et taille ;
- [ ] densité de points ;
- [ ] carte de chaleur.

Une carte tournée :

- [ ] à 45°, puis à 330° : même direction qu'à l'écran, étiquettes et fond compris ;
- [ ] à 45° dans un cadre très large : aucun coin vide.

### Travaux longs

Avec `JOBS_KEY` et `PUBLIC_URL` (voir [« Travaux longs »](../deploy/README.md#travaux-longs)). Lancer un atlas d'assez de pages pour durer plus de 35 minutes : au-delà, le jeton a forcément été renouvelé. Un atlas a 280 entités au plus : si le plus long finit avant 35 minutes, noter sa durée, et que le renouvellement n'a pas été essayé.

| Fait | Geste | Résultat attendu |
| --- | --- | --- |
| [ ] | Lancer l'atlas, donner l'accord, fermer l'onglet | Le travail se termine ; une notification l'annonce au retour |
| [ ] | Ouvrir le fichier | Toutes les pages y sont, cartes comprises |
| [ ] | Le relancer, puis se déconnecter de MapStudio sans l'annuler | Il se termine quand même |
| [ ] | Le relancer, donner l'accord avec un autre compte | Le travail est refusé, et l'écran dit pourquoi |
| [ ] | Le relancer, puis désactiver le compte d'essai | Il échoue. Noter au bout de combien de temps, puis réactiver le compte |

Refaire ces essais avec une série de 30 entités.

### Widget

- [ ] Suivre [« Installer »](../widget/README.md#installer), puis [« À essayer après l'installation »](../widget/README.md#à-essayer-après-linstallation).

## 4. Terminer

- [ ] Retirer de l'application les adresses `http://127.0.0.1:21000/…`, si elles y sont.
- [ ] Effacer `.env.portal`.
- [ ] Rendre la sortie du script, les cases et ces notes à l'équipe, par un canal interne : version, durées accordées, essais en échec avec leur heure.

La tâche des travaux longs n'est close que lorsque les lignes « Durée », « Deux connexions », « Révocation » et « La seconde après la révocation » sont cochées.
