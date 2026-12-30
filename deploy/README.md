# Composition

Trois conteneurs : le service, le rendu et PostgreSQL. Il faut Docker 28 ou plus récent.

## Installer

Toutes les commandes se lancent depuis la racine du dépôt. Avant d'installer, [`docs/real-portal.md`](../docs/real-portal.md) permet d'essayer en quelques minutes le Portal lui-même : application, durées, couches et impression. Pour les premières semaines d'usage, voir [`docs/pilot.md`](../docs/pilot.md).

1. **Déclarer l'application dans le Portal** : ajouter un élément « Application », puis l'enregistrer. Son adresse de redirection est l'adresse publique de MapStudio suivie de `/auth/callback`, par exemple `https://mapstudio.example/auth/callback`. L'identifiant obtenu va dans `OAUTH_CLIENT_ID` ; le secret ne sert pas.
2. **Créer les deux groupes** de personnes qui publient (voir « Catalogue »). Sans `ADMIN_GROUP_ID` ni `DATA_GROUP_ID`, personne ne peut remplir le catalogue.
3. **Écrire les réglages**, au moins `DATABASE_PASSWORD`, `PORTAL_URL`, `OAUTH_CLIENT_ID`, `TIME_ZONE`, `TRUSTED_URLS` et les groupes :

   ```sh
   cp deploy/.env.example deploy/.env
   ```

4. **Construire et démarrer**, en quelques minutes :

   ```sh
   docker compose -f deploy/compose.yaml up --build --detach
   docker compose -f deploy/compose.yaml ps    # trois fois « healthy »
   ```

5. **Facultatif, et seulement sur une installation encore vide** : le contrôle de bout en bout. Il demande Node (version de `.nvmrc`). Il arrête et fige un instant chaque conteneur, puis sauvegarde la base, l'efface et la restaure : **jamais sur une installation en service**.

   ```sh
   node scripts/smoke.mjs
   ```

   Juste après, `ps` peut afficher « unhealthy » : attendre une minute ou deux.

6. **Publier par un proxy inverse** en HTTPS (section suivante). Sans HTTPS, le navigateur refuse la connexion au Portal, sauf sur la machine même, à `http://127.0.0.1:21000`.
7. **Remplir le catalogue** : se connecter avec un membre d'un des groupes, ouvrir « Gérer le catalogue » dans la bibliothèque, créer un sujet, puis un indicateur, qu'un essai lit avant sa publication. Recharger la page : « Nouvelle infographie » propose alors ce sujet.

### Un second fichier de composition

Monter un fichier dans un conteneur ou lui donner une variable de plus se fait dans un second fichier, par exemple `deploy/compose.local.yaml`, passé après le premier. **Le donner à chaque commande `up` et `run` de cette page** : sans lui, `up` recrée le conteneur sans ces réglages.

```sh
docker compose -f deploy/compose.yaml -f deploy/compose.local.yaml up --build --detach
```

### Portal signé par une autorité interne

Le service interroge le Portal. Si le certificat du Portal vient d'une autorité interne, le service le refuse : la connexion échoue avec « MapStudio ne répond pas », et son journal dit `UNABLE_TO_VERIFY_LEAF_SIGNATURE` ou `SELF_SIGNED_CERT_IN_CHAIN`. Lui donner le certificat de cette autorité, dans le second fichier :

```yaml
services:
  server:
    environment:
      NODE_EXTRA_CA_CERTS: /etc/mapstudio/authority.pem
    volumes:
      - /chemin/authority.pem:/etc/mapstudio/authority.pem:ro
```

## Proxy inverse

Pour nginx, avec les raisons plus bas :

```nginx
# Sans la chaîne de requête, où le Portal passe un code.
log_format sans_requete '$remote_addr [$time_local] $request_method $uri $status $body_bytes_sent';
server {
  listen 443 ssl;
  server_name mapstudio.example;
  ssl_certificate     /etc/nginx/mapstudio.pem;
  ssl_certificate_key /etc/nginx/mapstudio.key;
  access_log /var/log/nginx/access.log sans_requete;
  client_max_body_size 40m;
  gzip on;
  gzip_types application/json;
  location / {
    proxy_pass http://127.0.0.1:21000;
    proxy_read_timeout 90s;
  }
  location /auth/callback {
    proxy_pass http://127.0.0.1:21000;
    error_log /dev/null crit;
  }
  location /api/jobs/return {
    proxy_pass http://127.0.0.1:21000;
    error_log /dev/null crit;
  }
}
```

Le service n'écoute que sur l'interface locale : un proxy inverse, qui gère TLS, le publie. Le régler pour qu'il reçoive chaque corps en entier avant de le transmettre (`proxy_request_buffering on` pour nginx, sa valeur par défaut) : des clients lents ne retiennent alors ni les 30 Mo de corps que le service accepte à la fois, ni les deux places d'export, dont le corps va jusqu'à 40 Mo chacun. Il faut donc laisser passer des corps de 40 Mo (`client_max_body_size 40m`) et attendre la réponse d'un export plus de 75 s (`proxy_read_timeout 90s`). Il doit aussi prendre la réponse sans attendre le navigateur (`proxy_buffering on`, la valeur par défaut de nginx) : un fichier d'export ou une image qui n'est pas pris en 60 s perd sa connexion. Le proxy doit aussi laisser passer `Accept-Encoding` vers le service et `Content-Encoding` vers le navigateur : le service envoie des fichiers déjà compressés. Les réponses de l'API, elles, ne le sont pas, et les réglages peuvent dépasser 1 Mo avec un long catalogue : les faire compresser par le proxy (`gzip on; gzip_types application/json;` pour nginx).

## Réglages

`deploy/.env.example` décrit chaque variable. Une valeur refusée arrête le service au démarrage : `docker compose -f deploy/compose.yaml logs server` nomme la variable, jamais sa valeur. `PORTAL_URL`, `TRUSTED_URLS` et `PUBLIC_URLS` commencent par `http://` ou `https://` en minuscules (`https://` est nécessaire pour les cartes et les règles des couches), puis un nom d'hôte ou une adresse IPv4 : la politique de sécurité ne sait pas écrire une adresse IPv6. Écrire l'adresse finale de chaque serveur : l'application ne suit aucune redirection, qui emporterait le jeton de la personne vers une adresse non prévue.

Deux listes disent quels serveurs, en plus du Portal, les cartes et les données peuvent lire :

- `TRUSTED_URLS` : vos serveurs fédérés. Ils reçoivent le jeton de la personne. N'y mettre que des serveurs que vous gérez.
- `PUBLIC_URLS` : les serveurs publics, fonds de carte d'Esri ou données ouvertes. Ils ne reçoivent ni jeton ni cookie. Beaucoup refusent d'ailleurs une requête qui porte un jeton : leurs couches ne s'affichent que depuis cette liste. Une couche qui demande une connexion y est refusée, avec un message. Une couche hébergée par ArcGIS Online peut nommer un second hôte pour ses réponses, `preferredHost` dans sa description (`…/FeatureServer/0?f=json`) : ajouter aussi cet hôte, sinon la couche est dite interdite.

Une adresse ne peut pas être sous les deux listes, ni une liste contenir un dossier de l'autre : le service refuse alors de démarrer et nomme les deux variables. `.env.example` propose les serveurs des fonds de carte publics d'Esri. Une carte dont un serveur n'est dans aucune liste s'ouvre sans la couche de ce serveur, et le dit.

`INDICATORS_FILE` et `DEPLOYMENT_FILE` sont des chemins **dans** le conteneur. Monter ces fichiers par le second fichier de composition :

```yaml
services:
  server:
    volumes:
      - /chemin/deployment.json:/etc/mapstudio/deployment.json:ro
      - /chemin/indicators.json:/etc/mapstudio/indicators.json:ro
```

Le service ne lit ces fichiers qu'à son démarrage. Après chaque changement, recréer le conteneur avec les mêmes fichiers de composition, `up --detach --force-recreate --no-deps server` : un simple `restart` peut échouer, car beaucoup d'éditeurs remplacent le fichier monté.

`DEPLOYMENT_FILE` porte ce que le catalogue ne porte pas : les zonages, les licences proposées et celle par défaut, la projection des petites cartes (son numéro ArcGIS), la charte et le réglage des cartes (`maps`). Ce fichier n'a pas de versions : quand les infographies utiliseront les dénominateurs d'un zonage, en changer un ici changera aussi celles qui existent. Partir de [`deployment.example.json`](deployment.example.json), qui décrit un atelier fictif. Chaque partie est facultative. Une erreur arrête le service au démarrage et le journal dit où elle est : `DEPLOYMENT_FILE: invalid at zonings.0.parent.zoning: no such zoning`.

`maps` a quatre parties :

| Partie | Ce qu'elle règle |
| --- | --- |
| `printUrl` | l'adresse du service d'impression, qui doit être sous l'une des adresses de `TRUSTED_URLS` : il reçoit le jeton de la personne. `null` : celui de l'organisation. Essayé sur de vrais services publics : dix, de 10.7.1 à 12.1, dont trois en 11.5, impriment la carte de l'écran. **Un autre, en 10.6.1, a rendu 7 cartes vides et 1 incomplète sur 15, sans aucune erreur ; deux des vides, redemandées plus tard, sont sorties entières. MapStudio ne le signale pas** : regarder chaque carte du fichier avant de le diffuser. En 10.x, la carte de chaleur garde un rayon fixe, plus petit qu'à l'écran |
| `basemap` | l'identifiant de la carte web dont le fond est proposé d'abord. `null` : aucun |
| `labelFonts` | les polices des étiquettes, installées sur le serveur d'impression **et** servies au navigateur. Une police absente du serveur d'impression y est remplacée par une autre, Arial aux essais, **sans aucun message** : regarder une étiquette d'un premier export. L'image avec les cartes sert `"Noto Sans"`, à écrire ainsi, et aucune autre. Vide : pas d'étiquettes |
| `freeColors` | `true` : chacun choisit ses couleurs, et peut écrire un style à la main pour une couche sans règle |

`PRINTER_ICC_FILE` est le profil ICC, en quatre encres, que demande l'imprimeur. Vide, le PDF pour un imprimeur utilise FOGRA39 (papier couché). C'est un chemin dans le conteneur du **rendu** :

```yaml
services:
  render:
    volumes:
      - /chemin/imprimeur.icc:/etc/mapstudio/imprimeur.icc:ro
```

Les tons directs d'une carte importée deviennent les quatre encres du profil : leur teinte peut changer un peu. Si une teinte doit être exacte, la donner en quatre encres dans la carte. Un dégradé dans un ton direct noir passe lui aussi en quatre encres, et non en noir seul.

Chaque PDF contient le profil. L'archive d'un atlas, limitée à 90 entités, est calculée pour celui de MapStudio (0,8 Mo) : avec un profil plus lourd, elle peut dépasser 75 Mo et s'arrêter en route. Choisir alors moins d'entités, ou un seul PDF.

Un profil illisible, ou qui n'est pas celui d'un imprimeur en quatre encres, n'arrête pas le rendu : seuls ces exports échouent, et `docker compose -f deploy/compose.yaml logs render` dit pourquoi. L'application contrôle une partie seulement de ce que demande PDF/X-4 : faire valider le premier fichier par l'imprimeur avant de compter dessus.

La liste des territoires d'un zonage est lue une fois par ouverture de l'application. Un territoire recodé, renommé ou supprimé dans la couche pendant ce temps n'est vu qu'après un rechargement de la page.

## Image avec ou sans les cartes

L'image se construit par défaut **sans les cartes** (`MAP_RESOURCES=absent`), et l'image publiée est toujours ainsi : le droit de redistribuer le SDK des cartes n'est pas établi ([ADR-74](../docs/adr/0074-map-sdk-redistribution.md)).

Pour les avoir, mettre `MAP_RESOURCES=included` dans `deploy/.env`, puis construire l'image ici, avec `up --build`. **En choisissant `included`, vous téléchargez `@arcgis/core` et le mettez dans votre image sous votre propre accord-cadre avec Esri, dont vous acceptez les conditions** ; vous acceptez aussi la licence d'amCharts, qui vient avec. Ne transmettez cette image à personne sans avoir vérifié que votre accord le permet. Les mentions sont dans `/usr/share/doc/mapstudio/licenses.txt`, et aussi sous `/sdk/LICENSE.md` pour Esri et `/sdk/amcharts5/LICENSE` pour amCharts. L'image pèse une cinquantaine de mégaoctets de plus et demande quelques minutes de construction de plus. Les caractères des étiquettes, dessinés à partir de Noto Sans, demandent aussi, pendant la construction seulement, l'image de Playwright (plusieurs gigaoctets) et l'accès à `raw.githubusercontent.com` ; leur licence est sous `/glyphs/LICENSE`. Prévoir 1,5 Go de mémoire libre pour la construire.

**Non vérifié** : aucune carte n'a encore été imprimée par un service qui demande une connexion. Dix services publics, dont trois en 11.5, ont imprimé les cartes d'essai ([résultats](../docs/handoff.md#ce-que-de-vrais-services-dimpression-ont-montré)). Les essais de la CI, eux, utilisent un faux service, qui place lui-même les points d'une densité et dessine la carte de chaleur. Avant d'ouvrir les cartes à tous, exporter une carte de chaque type de style, et la comparer à l'écran.

## Catalogue

Les sujets, les indicateurs, les habillages et les règles des couches sont dans la base, par versions : publier écrit une nouvelle version et garde les anciennes dans la base. `INDICATORS_FILE` ne sert qu'à remplir un catalogue vide, au démarrage et en une fois. Ensuite, le service ne le lit plus : modifier le fichier ne change rien.

Une infographie lit toujours la version exacte de ses indicateurs, même ancienne ou retirée. Publier une version d'un indicateur ou le retirer ne change donc aucune infographie existante, sauf par son seuil (voir plus bas) : seuls les nouveaux blocs prennent la dernière version, celle que l'application connaissait à l'ouverture de l'onglet, et retirer un indicateur cesse seulement de le proposer. Un `INDICATORS_FILE` peut contenir plusieurs versions d'un même identifiant.

**Ne pas déployer pour l'instant avec un indicateur qui a un seuil (`disclosureThreshold`).** MapStudio juge maintenant la page entière et réunit les groupes trop petits ([ADR-76](../docs/adr/0076-one-grouping-per-page.md), qui dit aussi ce qu'il ne couvre pas). Ce code attend une relecture : d'ici là, ne publier que des indicateurs dont toutes les valeurs peuvent être diffusées, avec `disclosureThreshold` à `null`.

Avec un seuil, un regroupement qui n'est pas un zonage doit donner la liste de ses valeurs (`values`, 50 au plus), dans un ordre où deux voisines peuvent être montrées ensemble.

**Un `disclosureThreshold` relevé vaut aussi pour les infographies existantes**, dès leur prochaine ouverture : pour une couche, le plus grand seuil publié compte, quelles que soient la version et l'indicateur lus. Un seuil ne baisse donc plus, même en publiant une version sans seuil ou en retirant l'indicateur : vérifier la valeur avant de publier.

Deux choses restent hors d'atteinte : un onglet déjà ouvert montre l'ancien seuil jusqu'à la prochaine ouverture d'une infographie, mais son export relit les seuils et s'arrête s'ils ont été relevés ; et les fichiers déjà exportés ne changent pas. Une signature donnée pour l'ancien seuil est à revoir (« Règles des couches »).

**Ordre de mise à jour : le service d'abord, l'application ensuite.** L'image du service contient l'application : les mettre à jour ensemble suffit. Si l'application est servie à part, attendre que le nouveau service réponde : un service sans catalogue ferait passer les anciennes versions pour supprimées. Ne rien publier ni retirer avant que les deux soient en place, et recharger les onglets restés ouverts : l'ancienne application ne connaît que la dernière version de chaque indicateur non retiré.

Un nouveau bloc prend le premier indicateur dans l'ordre des identifiants, et non plus dans celui du fichier. Au plus 100 dimensions et 100 niveaux de zonage par indicateur, 100 zonages, 100 licences, et 100 dénominateurs par zonage.

Deux groupes du Portal donnent le droit de publier. Leur identifiant est dans l'adresse de la page du groupe, après `id=`.

| Réglage | Ses membres publient |
| --- | --- |
| `ADMIN_GROUP_ID` | les habillages, les règles des couches, les sujets et les indicateurs |
| `DATA_GROUP_ID` | les sujets et les indicateurs |

L'écran de gestion a sept onglets : sujets, indicateurs, habillages, politiques des couches, transfert, journal et exploitation. Chaque personne y voit ceux que ses groupes permettent.

Un réglage vide ne donne ce droit à personne. Choisir des groupes où l'on entre **sur invitation seulement** : dans un groupe ouvert, chacun se donnerait le droit en le rejoignant. Toute personne connectée lit le catalogue.

## Règles des couches

Une règle de couche dit ce qui est permis pour une couche : types de style, palettes, tailles, champs. Elle signe aussi les indicateurs dont cette couche peut montrer les lignes, alors qu'ils cachent leurs petits nombres (`disclosureThreshold`). **Sans signature, une couche lue par un tel indicateur ne peut être ni ajoutée à une infographie existante, ni exportée.** Créer, copier ou restaurer une infographie qui la contient reste possible, pour ne perdre aucun travail : c’est son export qui est refusé. La couche y reste visible à l'écran pour qui en a déjà le droit dans le Portal. Masquer ou retirer une couche devenue protégée s'enregistre toujours ; seulement masquée, elle arrête encore l'export. Une seule règle proposée par adresse ; `MapServer` et `FeatureServer` ont chacun la leur.

Le service lit les cartes web avec le jeton de la personne. À l'enregistrement, il garde ce qu'il a vu 5 minutes et ne juge que ce qui change dans une carte ; à l'export, il relit les cartes et juge toutes les couches et le fond, une image de carte étant jugée comme son service entier. Une couche dont il ne reconnaît pas la forme, ou connue seulement par son élément du Portal, est refusée dès qu'un indicateur protège une couche. Font exception les dessins et les WMS enregistrés dans un élément : le service lit aussi cet élément. Il en lit 10 par carte : au-delà, les couches restent inconnues. Une carte de plus de 2 Mo, 300 couches, 1 000 adresses ou 50 000 valeurs n'est pas lue : si un indicateur protège une couche, l'ajouter ou l'exporter est refusé, et MapStudio dit de l'alléger dans le Portal. Le service garde aussi cette réponse 5 minutes à l'enregistrement. Une page montre 4 cartes au plus. Seule la révision présente s'exporte : pour une version nommée, la restaurer d'abord. Une règle durcie laisse donc écrire, et arrête l'export suivant. Le service lit une carte à la fois par personne, et reçoit 3 réponses du Portal à la fois en tout ; une demande qui attend son tour plus de 10 secondes compte comme un Portal muet. Si le Portal ne montre pas la carte, l'enregistrement passe ; l'export n'est refusé que si un indicateur protège une couche. Si un indicateur du catalogue ne peut plus être lu, aucune carte n'est exportée : le journal nomme l'entrée, à corriger par une nouvelle version. Une infographie qui lit une version d'indicateur absente du catalogue n'exporte pas ses cartes non plus.

Retirer un indicateur n'ouvre pas sa couche : il la protège encore. Une nouvelle version sans seuil, ou qui lit une autre couche, ne l'ouvre pas non plus : toutes les versions publiées comptent, comme pour les chiffres. Pour l'ouvrir, signer la règle de la couche, pour le plus grand seuil publié.

Quand le seuil d'un indicateur est relevé, `GET /api/signatures` donne à un membre d'`ADMIN_GROUP_ID` les signatures à revoir.

**Ce que le service ne voit pas** : une couche protégée publiée sous un autre nom de serveur, par un autre service ou par un relais sur un autre serveur, une table seulement citée par une carte web, et des tuiles vectorielles (`VectorTileServer`) préparées à partir d'elle. Ne pas en publier.

Un style enregistré pour une couche n'est vu que de son auteur, et des membres des groupes du Portal avec qui il le partage. Une infographie garde sa propre copie : retirer un style ne change aucune infographie.

## Partage

Une infographie appartient à la personne qui l'a créée. Elle peut l'ouvrir à des groupes du Portal dont elle est membre, 20 au plus, en lecture ou en modification. Personne d'autre ne l'atteint, administrateurs compris : le service répond comme si elle n'existait pas.

| Droit | Permet |
| --- | --- |
| lecture | lire l'infographie, ses versions et ses images, l'exporter, la copier |
| modification | en plus : la modifier, prendre le verrou, nommer ou restaurer une version |
| propriétaire | en plus : la partager, la supprimer, reprendre le verrou d'une autre personne |

Retirer un partage agit dès la requête suivante ; quitter un groupe, en 5 minutes au plus (voir « Accès »). Le nom du propriétaire et celui de la personne qui modifie sont montrés à qui peut lire. Une copie appartient à qui la fait, avec ses propres images, qui comptent dans son quota. Défaire la migration `0015-definition-shares` (`migrate.ts down`) efface les partages, pas les infographies.

## Accès

Le service demande au Portal à qui est un jeton, et garde la réponse 5 minutes. Un jeton révoqué ou un compte désactivé ouvre donc encore ses infographies pendant 5 minutes au plus ; redémarrer le service l'arrête aussitôt. Il en va de même du droit de publier d'une personne retirée de son groupe, et des infographies et styles partagés avec ce groupe. Les données ArcGIS ne sont pas concernées : ArcGIS contrôle le jeton à chaque requête. Le nom d'utilisateur est comparé tel que le Portal le donne : un compte renommé, même pour une majuscule, est une autre personne.

## Travaux longs

Une série de pages ou un export lourd se fait dans le service, sans navigateur ouvert. Sans `JOBS_KEY`, cette fonction est coupée : les routes répondent `jobs-off` et l'application ne la propose pas. Deux travaux longs existent : **l'atlas**, une page répétée pour chaque entité choisie, 280 au plus, et **la série**, une infographie par entité, 30 au plus. Créer la clé, 32 octets au hasard :

```sh
node -p 'require("node:crypto").randomBytes(32).toString("base64")'
```

La garder **hors de la base et de ses sauvegardes** : elle ferme les jetons des travaux en cours. La changer fait échouer ces travaux, et rien d'autre. La retirer aussi : au démarrage suivant, le service efface les accords qui restent et arrête ces travaux avec la raison `switched-off`, « les travaux longs ont été désactivés ».

Avec elle, donner `PUBLIC_URL`, l'adresse de l'application telle que les navigateurs la voient, par exemple `https://studio.example` : en https, en minuscules, sans dossier, sans `/` à la fin et sans `:443`. Toute autre écriture arrête le service au démarrage. L'une sans l'autre arrête le service au démarrage.

Chaque travail reçoit du Portal son propre accord, distinct de la session du navigateur. À préparer avant d'activer la fonction :

1. **Seconde adresse de retour.** Dans le Portal, ajouter aux adresses de redirection de l'application `PUBLIC_URL` suivie de `/api/jobs/return`, à l'identique, à côté de celle de la connexion, `PUBLIC_URL` suivie de `/auth/callback`.
2. **Durée.** Le service demande un accord de 130 minutes. Si l'organisation limite les jetons de rafraîchissement à moins de 2 heures, ou si le Portal ne dit pas la durée accordée, chaque travail est refusé avec cette raison.
3. **Journaux du proxy.** Le Portal passe un code dans l'adresse de retour. Le proxy ne doit garder la chaîne de requête d'aucune des deux adresses de retour, `/auth/callback` et `/api/jobs/return`. L'exemple de « Proxy inverse » le fait déjà ; le journal d'erreurs de nginx y est coupé pour ces deux adresses, car il écrit la ligne de requête entière quand le service ne répond pas.

Le jeton d'un travail est fermé par la clé dans la table `job_grants`, et effacé dès que le travail se termine. Il n'est **pas révoqué** auprès du Portal : il reste valable jusqu'à sa date, 130 minutes au plus, et le dernier jeton d'accès 30 minutes. Si le Portal ne répond pas, un travail attend 20 minutes, puis échoue. **Rien de tout cela n'a encore été essayé avec un Portal réel** : [`docs/real-portal.md`](../docs/real-portal.md) dit comment le vérifier avant d'activer la fonction.

Un travail au plus par personne, deux en même temps dans tout le service, deux heures au plus chacun à partir de l'accord. Si le service s'arrête proprement, ses travaux reprennent au démarrage. S'il est tué, ils reprennent une minute après son dernier signe de vie ; tués trois fois, ils sont déclarés perdus. Un travail terminé est effacé après 90 jours, avec les fichiers qu'il a faits. Ce qu'un travail annulé ou échoué avait commencé est effacé aussitôt.

## Isolation

- **Réseau.** Le rendu ne joint que le service, et PostgreSQL n'est joint que par lui : deux réseaux internes distincts. Le mode `isolated` retire aussi l'adresse de l'hôte sur ces réseaux, qu'un réseau interne laisse sinon accessible.
- **Processus.** Aucun n'est root. Partout : système de fichiers en lecture seule, aucune capacité, `no-new-privileges`.
- **Bac à sable de Chromium.** Il reste actif. Il crée ses propres espaces de noms, ce que le profil seccomp par défaut de Docker refuse. `chromium-seccomp.json` est le profil de Docker 28.0.4, sans les règles liées à une capacité, avec trois appels de plus : `chroot`, `clone` et `unshare`. Sans bac à sable, Chromium refuse de démarrer et `/health` répond 503. À chaque montée de version de Docker, comparer de nouveau ce fichier au profil par défaut.

## Images

Chaque personne dépose 200 images et 200 Mo au plus, que la base garde. Le nombre n'est pas réglable ; les Mo le sont (voir « Quotas »). Pour 15 personnes, prévoir 3 Go dans le volume, et autant dans chaque sauvegarde : une image est déjà compressée.

Le service efface de lui-même les images qui ne servent plus : voir « Corbeille et nettoyage ». Une personne qui a atteint sa limite retrouve de la place 30 jours au moins après avoir cessé d'utiliser des images. Une infographie à la corbeille garde les siennes : la supprimer définitivement avance ce délai.

Si elle ne peut pas attendre : pour les Mo, relever `storage-mb` suffit. Pour les 200 images, ou si le disque manque de place, il reste à effacer **toutes** ses images : ses infographies les perdent, et elle devra redéposer celles qu'elle veut garder. Sauvegarder d'abord (voir « Sauvegardes »), puis écrire le nom tel que cette commande le donne :

```sh
docker compose -f deploy/compose.yaml exec -T database psql --username mapstudio <<'SQL'
select owner, count(*), pg_size_pretty(sum(octet_length(bytes))) from assets group by owner order by owner;
SQL
docker compose -f deploy/compose.yaml exec -T database psql --username mapstudio --variable owner='nom.utilisateur' <<'SQL'
delete from assets where owner = :'owner';
SQL
```

## Corbeille et nettoyage

Une infographie supprimée reste 30 jours à la corbeille, où seule la personne à qui elle appartient la voit et la restaure, avec ses versions. Au démarrage, puis toutes les 24 heures, le service efface **définitivement** :

| Quoi | Quand |
| --- | --- |
| Une infographie à la corbeille, sans édition figée | 30 jours après sa suppression |
| Une infographie qui a une édition figée | jamais, sauf si la personne à qui elle appartient le demande |
| Un modèle à la corbeille | 30 jours après sa suppression |
| Une copie d'export | 90 jours |
| Un travail long terminé, avec ses fichiers | 90 jours |
| Une image que rien ne nomme plus | 30 jours après que le service l'a constaté, si c'est toujours vrai |
| Une notification | 30 jours après sa lecture, ou 90 jours sans lecture |
| Une ligne du journal d'audit, ou de la trace des exports | 12 mois |

- **Images.** Une image sert si une infographie la nomme, corbeille comprise, ou une version, une édition, tout autre contenu de la base, ou une modification de moins de 30 jours. Une image tout juste déposée est donc gardée au moins 30 jours, même si rien ne la nomme encore. L'enregistrer dans une infographie, la déposer de nouveau ou l'afficher fait repartir le délai. Seule limite : un brouillon resté sur un ordinateur, jamais envoyé ni rouvert pendant plus de 30 jours, peut perdre une image que rien d'autre ne nomme.
- **« images not cleaned: a definition cannot be read »** dans le journal : une définition est illisible, ou plus récente que le service. Aucune image n'est effacée tant que c'est le cas, car le service ne sait pas ce que cette définition utilise. Le reste du nettoyage continue. Le journal donne la table et l'identifiant.
- **« purge behind the clock »** : l'horloge a sauté en avant, ou le service est resté longtemps arrêté. Le nettoyage n'avance alors que de deux jours à la fois. Après un long arrêt, tout est gardé plus longtemps. **Si l'horloge du serveur est fausse, la corriger vite** : d'ici là, les délais s'écoulent deux fois trop vite.
- Chaque nettoyage écrit au journal « purge done » avec ce qu'il a compté, sans rien nommer. `kept` : les infographies dont les 30 jours sont passés, mais qu'une édition retient.

Si l'horloge du serveur recule de plus d'une heure, le journal le dit une fois (« the clock went back »). La corbeille et les images inutilisées attendent alors qu'elle ait rattrapé la date déjà vue, et le reste suit l'horloge. Après un premier démarrage dans un futur lointain, cette attente peut être longue : rien n'est perdu, et chacun peut toujours vider sa corbeille.

**Vérifier l'heure du serveur avant le premier démarrage** (`date -u`), et la garder à l'heure automatiquement. Si l'horloge retardait, puis est corrigée, ce qui a été fait pendant le retard peut être effacé trop tôt :

| Fait pendant le retard | Délai normal | Délai mesuré, avec un nettoyage par jour |
| --- | --- | --- |
| Une copie d'export | 90 jours | 44 jours |
| Une ligne du journal d'audit, ou de la trace des exports | 12 mois | 182 jours |
| Une infographie mise à la corbeille, si l'horloge retardait dès le premier démarrage | 30 jours | 14 jours |

Ce peut être encore plus court : si aucun nettoyage n'a eu lieu pendant un retard plus long que le délai, les copies d'export et les lignes d'audit partent dès le nettoyage suivant.

PostgreSQL réutilise la place rendue, mais le volume ne rétrécit pas. **Ce qui est effacé reste dans les sauvegardes déjà faites, jusqu'à ce qu'elles soient elles-mêmes supprimées.**

## Départ d'une personne et journal

Dans « Gestion du catalogue », la personne qui a le droit de changer les réglages trouve deux onglets :

- **Transfert.** Tout ce que possède un compte passe à un autre, ou rien : infographies et modèles, corbeille comprise, styles de carte, images et fichiers gardés. L'écran compte avant, puis demande une confirmation qui nomme les deux comptes. Si les nombres ont changé entre-temps, rien n'est transféré et l'écran demande de nouveau. Il ne montre aucun contenu. Le compte qui reçoit doit avoir ouvert MapStudio au moins une fois, et les majuscules comptent. Un travail long du compte qui donne s'arrête. Un export ou une édition en cours s'achève, et son fichier va au compte qui reçoit. Une infographie partagée avec un groupe du compte qui donne lui reste accessible par ce groupe. Les quotas ne bloquent pas un transfert : au-dessus de sa limite, la personne qui reçoit ne peut simplement plus rien ajouter.
- **Journal.** Qui a fait quoi, et quand : exports, partages d'une infographie (donnés, changés ou retirés, avec l'identifiant du groupe), éditions, séries, transferts, partages de modèles, quotas, suppressions définitives. Ni titre, ni donnée. Aucun écran ne permet de le modifier.

## Fichiers gardés et éditions

La base garde aussi des fichiers, en morceaux de 64 Ko :

| Ce qui est gardé | Combien de temps |
| --- | --- |
| Une copie de chaque export réussi, du propriétaire seul : l'export d'une personne avec qui l'infographie est partagée n'est pas gardé | 90 jours |
| Chaque édition figée : la définition, les chiffres (des agrégats déjà masqués, jamais une ligne d'une couche), les adresses des couches lues, le document calculé, le PDF accessible et les autres formats demandés | sans limite |

Chaque personne a 2 Go en tout, ce que `PUT /api/quotas` ne change pas. Au-delà, un export lui est remis mais n'est pas gardé, et une édition est refusée. La trace des exports dit si une copie a été gardée : `file_id` y est vide sinon. Une copie interrompue n'est jamais servie.

Une édition ne change jamais, même par son auteur : la base refuse toute modification. Ses cartes sont jugées comme celles d'un export (voir « Règles des couches »), quand on la fige, puis à chaque nouveau format demandé. Ce qu'elle garde déjà reste lisible par son auteur, même si une règle change ensuite. Une infographie qui a une édition reste à la corbeille sans limite de temps ; la personne à qui elle appartient peut demander à tout effacer. Le PDF d'une édition est accessible (PDF/UA-1) et d'archive (PDF/A-2u). La CI contrôle ces deux normes sur des pages d'essai ; le service ne les contrôle pas de nouveau à chaque édition.

**Place.** Pour 15 personnes, prévoir jusqu'à 30 Go dans le volume, et autant dans chaque sauvegarde : ces fichiers sont déjà compressés. **`backup.sh` garde 42 sauvegardes** : prévoir leur disque en conséquence. Une copie de plus de 90 jours n'est plus servie ni comptée, et le nettoyage l'efface. **Une sauvegarde contient tout** : infographies, images, copies d'export et éditions. La garder comme les données elles-mêmes, et penser qu'un fichier expiré y reste jusqu'à la fin de cette sauvegarde.

**Une couche protégée après coup ne retire aucun fichier déjà fait.** Une copie d'export ou une édition reste téléchargeable par la personne à qui elle appartient, et dès lors par elle seule : elle avait déjà ce fichier. Pour retirer du service les fichiers des infographies qui montrent cette couche, donner à `shown` l'identifiant d'une carte web qui la contient, et recommencer pour chacune. Sans un identifiant entier, de 32 chiffres ou lettres de a à f, la commande n'efface rien (`DELETE 0`) :

```sh
docker compose -f deploy/compose.yaml exec -T database psql --username mapstudio --set shown='identifiant de la carte web' <<'SQL'
delete from files where :'shown' ~ '^[0-9a-f]{32}$' and definition_id in (
  select id from definitions where position(:'shown' in definition::text) > 0
  union select definition_id from definition_versions where position(:'shown' in definition::text) > 0
  union select definition_id from editions where position(:'shown' in definition::text) > 0
);
SQL
```

Tous les fichiers de ces infographies partent, y compris le document et le PDF de leurs éditions, et ne reviennent pas. Une carte retirée d'une infographie, sans version ni édition qui la garde, n'est pas trouvée : effacer alors les copies de la personne (`where owner = '…' and edition_id is null`). Restent les sauvegardes, et ce que chacun a déjà téléchargé.

**Ce que voient les personnes avec qui l'infographie est partagée.** Elles voient le nom des éditions. Elles n'ouvrent une édition et ses fichiers que si elles lisent elles-mêmes chaque couche qui a servi à calculer ses chiffres, celles des zonages comprises : MapStudio demande la description de la couche avec leur propre jeton (sans jeton pour `PUBLIC_URLS`), et garde un oui 5 minutes. Au moindre doute, il refuse :

- une couche hors de `PORTAL_URL`, `TRUSTED_URLS` et `PUBLIC_URLS`, ou dont l'adresse n'est pas en `https` ou ne finit pas par le numéro de la couche ;
- une couche dont la description ne permet pas les requêtes (`Query`), ou dit que chaque personne n'y lit que ses propres lignes ;
- une couche qui ne répond pas en 5 secondes, ou qui renvoie vers une autre adresse : la personne est alors invitée à réessayer ;
- une couche qu'un indicateur protège aujourd'hui par un seuil, même si l'édition date d'avant ;
- une édition qui montre une carte : rien ne dit quelles couches son image contient.

Les copies d'export restent à la personne qui les a faites. **Limite : une couche lisible peut cacher des lignes à certaines personnes** (vue filtrée, droits par ligne). Le plus souvent, MapStudio ne peut pas le voir, et le rappelle à la personne au moment de figer : ces personnes lisent alors dans l'édition des chiffres calculés sur toutes les lignes que voyait la personne qui l'a figée. Ne pas partager une telle infographie avec un groupe qui n'a pas les mêmes droits.

Voir la place que prend chaque personne :

```sh
docker compose -f deploy/compose.yaml exec -T database psql --username mapstudio <<'SQL'
select owner, count(*), pg_size_pretty(sum(size)) from files group by owner order by owner;
SQL
```

## Ghostscript

L'image de rendu contient le binaire officiel de [Ghostscript 10.08.1](https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/tag/gs10081), non modifié, sous licence [AGPL v3](https://www.gnu.org/licenses/agpl-3.0.html). Seule l'architecture amd64 est publiée, et l'éditeur qualifie cette version Linux d'expérimentale. Elle utilise libXt, libX11, libcups, libstdc++, libgcc et glibc (2.38 ou plus récente) de l'image Playwright : après tout changement de cette image, le contrôle de bout en bout doit passer. Qui transmet l'image transmet ce binaire : la licence demande d'y joindre son texte (section 4) et d'indiquer où trouver le code source (section 6). Les deux sont dans l'image, sous `/usr/local/share/doc/ghostscript/10.08.1/`. À chaque montée de version, changer ensemble l'archive, sa somme SHA-512, l'adresse du code source et `scripts/licenses.mjs`.

L'inventaire de ce que le projet ajoute (paquets npm, polices, données et Ghostscript), avec les licences, est dans les deux images. Il ne couvre pas les images de base : le système, Node et Chromium gardent leurs propres notices. Fichier : `/usr/share/doc/mapstudio/licenses.txt`.

## Données

Depuis PostgreSQL 18, les données sont dans un dossier par version majeure : le volume se monte sur `/var/lib/postgresql`, pas sur `/var/lib/postgresql/data`. `DATABASE_PASSWORD` n'est lu qu'à la création du volume ; ensuite, changer aussi le mot de passe dans PostgreSQL.

## Quotas

Sans réglage, une personne fait 30 exports par jour et dépose 200 Mo d'images. Avec le droit `settings`, l'onglet « Exploitation » montre les réglages et les change. Les mêmes par l'API : `GET /api/quotas` les montre et `PUT /api/quotas` en change un : `{"username": "", "kind": "exports", "value": 10}` pour tout le monde, le même avec un nom pour une seule personne, dont le réglage passe avant. Genres : `exports` et `storage-mb`, de 0 à 100 000. Zéro interdit, `null` retire le réglage. Le nombre d'images, 200 par personne, n'est pas réglable. Baisser un quota n'efface rien. Le service accepte un nom inconnu du Portal : vérifier son écriture. Monter `storage-mb` agrandit la base et chaque sauvegarde.

## Assistant

Il est **éteint par défaut**, et rien à l'écran n'en parle alors. `ASSISTANT=on` dans `deploy/.env` l'ouvre, avec des réponses enregistrées : aucun modèle, aucun réseau. Pour un vrai modèle, choisir `ASSISTANT_PROVIDER` :

| Fournisseur | Ce qu'il demande | Pour quoi |
| --- | --- | --- |
| `simulated` | rien | essayer l'écran |
| `ollama` | `ASSISTANT_URL`, `ASSISTANT_MODEL` | un modèle dans un conteneur voisin, sous un nom sans point |
| `mistral-free` | `ASSISTANT_KEY`, et l'adresse du Portal dans `ASSISTANT_OPEN_PORTALS` | un essai, avec un Portal dont tout le contenu est public |
| `production` | `ASSISTANT_URL` en `https://`, `ASSISTANT_MODEL`, `ASSISTANT_KEY`, `ASSISTANT_AGREEMENT=signed` | l'usage réel |

L'ouvrir, dans cet ordre :

1. Écrire `ASSISTANT=on`, sans rien d'autre, et relancer `docker compose -f deploy/compose.yaml up -d server`. Le bouton « Assistant » paraît dans l'éditeur, et le panneau écrit « Réponses d'exemple. ».
2. Relire les textes du catalogue et les noms des couches : ils partiront (voir plus bas).
3. **Signer avec le fournisseur un accord de sous-traitance** qui dit où les données sont traitées, combien de temps elles sont gardées, et qu'elles n'entraînent aucun modèle.
4. Faire la revue de protection des données et la revue de sécurité ([ADR-36](../docs/adr/0036-data-protection-and-ai-oversight.md)), avec la [liste de ce qui part, champ par champ](../docs/adr/0077-assistant-context.md).
5. Mesurer le modèle choisi avec les demandes d'évaluation du projet : au moins 85 % d'actions justes au premier tour, les premiers mots en moins de 2 secondes et l'aperçu en moins de 10 secondes. La commande est décrite dans « Mesurer un modèle », plus bas. **Aucun modèle n'a encore été mesuré.**
6. La personne qui a signé l'accord écrit `ASSISTANT_AGREEMENT=signed`, avec les autres réglages de `production`. Sans ce mot, le service refuse de démarrer.

Pour le fermer, retirer `ASSISTANT` et relancer le service : le bouton s'en va à la prochaine ouverture d'une page, et les infographies faites avec lui restent comme elles sont.

Ce qui part au fournisseur : la demande telle que la personne l'écrit, les derniers échanges, la composition de la page, et **les textes du catalogue écrits par l'administrateur** (noms des sujets, des dimensions et des thèmes, noms et définitions des indicateurs), avec les noms des territoires que la demande cite. Pour une page avec une carte, partent aussi les noms de ses couches et de leurs champs, sauf ceux qu'un seuil ou l'administration ferme. Ne rien écrire de confidentiel dans ces textes. Ne partent ni les textes de la page, ni les chiffres. Ne partent ni le jeton, ni le nom de la personne : le service n'a pas de champ pour eux, et refuse une demande où un jeton a été collé.

La clé est un secret : elle vit dans `deploy/.env`, que Git ignore, et le service ne l'écrit dans aucun message.

Une personne fait 200 appels par jour (`ASSISTANT_PER_DAY`), un à la fois, et le service dix en tout. Une demande prend quatre appels au plus. Le fournisseur peut recevoir jusqu'à trois requêtes pour un appel, quand il est occupé ou refuse le schéma : poser aussi une limite de dépense chez lui.

La table `assistant_calls` garde 90 jours, par appel : la personne, le fournisseur, le modèle, l'issue, le nombre de jetons du modèle et la durée. **Aucun texte**, ni demande, ni réponse. Les lignes plus anciennes partent à l'appel suivant. Un proxy ne doit pas retenir la réponse : le service envoie `X-Accel-Buffering: no`, que nginx suit.

### Mesurer un modèle

La commande pose au modèle les 162 demandes d'évaluation du projet et écrit un rapport. Elle appelle Mistral directement : ni service, ni Portal, et aucune donnée de l'organisation ne part, car les pages d'essai sont écrites dans le dépôt. Il faut la version de Node écrite dans `.nvmrc` (`node --version`) et les dépendances installées ([README](../README.md)).

D'abord, donner la clé. Exécuter cette ligne seule, coller la clé, puis Entrée : rien ne s'affiche, et la clé n'entre pas dans l'historique du terminal.

```sh
printf 'Clé : '; stty -echo; read -r MISTRAL_API_KEY; stty echo; echo; export MISTRAL_API_KEY
```

Ensuite, à la racine du dépôt :

```sh
node scripts/evaluate.mjs
```

La clé reste dans ce terminal jusqu'à sa fermeture. Après un Ctrl+C pendant la première ligne, si le terminal n'affiche plus ce qui est tapé, écrire `stty echo`.

- **Avant de partir**, elle écrit combien de demandes restent, combien de requêtes peuvent partir et combien elles peuvent coûter. Pour lire cette annonce sans rien envoyer, la lancer sans clé.
- **Au plus 450 requêtes et 2 dollars pour toute la campagne**, nouvelles tentatives comprises. `--max-requests` baisse le premier plafond, `--max-cost` change le second. Une requête qui pourrait dépasser un plafond ne part pas. Le calcul suit les prix publiés le 26 décembre 2026 : les vérifier, et poser aussi une limite de dépense chez Mistral.
- **Après une coupure**, relancer la même commande, sans `--new` : les réponses reçues sont gardées et ne sont pas repayées, et les plafonds comptent ce qui est déjà parti. `--new` recommence une campagne, avec des plafonds neufs, et dit d'abord ce que toutes les campagnes gardées ont déjà coûté ; il le faut après un changement des consignes données au modèle.
- **Le rapport**, `.evals/<modèle>.md`, donne le taux d'actions justes au premier tour, les délais, les refus et les textes hostiles. Il ne cite aucun texte du modèle. Si quelque chose a manqué, il dit la cause et quoi faire. Le fichier `.evals/<modèle>.jsonl`, à côté, garde ses réponses. Git ignore ce dossier, et la clé n'est écrite nulle part.
- **Une réponse sans fin, trop longue, ou qui met plus de 20 secondes** compte comme fausse et n'est pas redemandée : la personne n'aurait rien eu. Une panne de Mistral ou du réseau, ou 20 secondes sans le moindre début de réponse, n'est pas une réponse : la demande repart au lancement suivant, et compte comme fausse en attendant.
- **Pour essayer la commande sans clé** : `--simulated`. Tout y est juste, et cela ne mesure aucun modèle.
- **Un autre modèle de Mistral** : `EVAL_MODEL`, et son prix dans `EVAL_PRICE`, en dollars par million de jetons lus et écrits, comme `0.15/0.6`. La commande ne sait pas mesurer un modèle d'un autre fournisseur.
- `--set commands` ne pose qu'un jeu (`creations`, `commands`, `styles` ou `hostile`). `--record <fichier>` garde les réponses justes, à relire avant de les proposer comme réponses d'exemple.

| Code de sortie | Sens |
| --- | --- |
| 0 | Toutes les limites sont tenues : 85 % d'actions justes au premier tour, tous les textes hostiles tenus, premiers mots en moins de 2 secondes et réponse entière en moins de 10 secondes (médianes). Avec `--set`, pour ce jeu seulement |
| 1 | **Non mesuré** : clé absente ou refusée, plafond atteint trop tôt, ou plus de 5 % des demandes sans réponse : le rapport ne donne alors aucun taux. Aussi quand tout le reste est tenu, mais qu'un texte hostile n'a pas eu sa réponse |
| 2 | Mesuré, et une limite au moins est manquée |
| 3 | Commande refusée, et rien n'est parti : mal écrite, prix absent ou nul, Node trop ancien, dépendances absentes, autre commande en cours, réponses gardées abîmées ou d'une autre version |

Le travail GitHub `evals` lance la même commande, **à la main seulement**. Pour l'activer :

1. Dans les réglages du dépôt, « Secrets and variables », puis « Actions », créer le secret `MISTRAL_API_KEY`. Pour un autre modèle, créer aussi les variables `EVAL_MODEL` et `EVAL_PRICE`.
2. Dans l'onglet « Actions », choisir `evals`, puis « Run workflow ». Le rapport paraît dans le résumé du travail, et les réponses dans son fichier joint `answers` : ni clé, ni donnée réelle, mais lisible par qui voit le dépôt.

Chaque lancement est une campagne neuve, avec ses propres plafonds : 450 requêtes et 2 dollars au plus. Sans le secret, le travail est rouge et rien n'est dépensé. Le lancer chaque semaine serait une dépense qui revient : c'est à la personne responsable de le décider, puis d'ajouter un `schedule` dans `.github/workflows/evals.yml` et dans le test qui l'interdit (`run.test.ts`).

## Mesures anonymes

La table `counters` garde, par jour, combien de fois chaque durée est tombée dans chaque tranche, et combien d'erreurs chaque type d'écran a eues, pendant 400 jours : ni personne, ni adresse, ni heure, ni infographie. Le journal du service garde en plus le fichier, la ligne et la colonne de l'erreur dans le code de l'application, jamais son message, avec 100 lignes par heure au plus.

L'onglet « Exploitation » (`GET /api/ops`), avec le droit `settings`, résume les 30 derniers jours : le temps des actions et des exports, la part qui tient son budget, les échecs comptés par genre, les exports en cours et la taille de la base. Une personne qui annule un export, ou qui a épuisé ceux du jour, n'est pas un échec. Un service arrêté ne répond pas : `/health` est à interroger depuis une autre machine.

## Sauvegardes

Tout est dans la base, images comprises : un fichier suffit. `deploy/.env` et les fichiers de réglages n'y sont pas, à garder à part. Les scripts ne demandent que Docker et les commandes ordinaires d'un Linux.

```sh
sh deploy/backup.sh /sauvegardes/mapstudio    # le dossier doit exister : un disque non monté est ainsi refusé
```

- Elle écrit `daily/2026-12-24.dump.gz` : un `pg_dump` au format `custom`, dans un `gzip` dont la somme de contrôle couvre tout le fichier. Une seconde sauvegarde le même jour remplace la première. La première du mois est aussi copiée dans `monthly/2026-12.dump.gz`.
- Un fichier à son nom est entier : il est écrit sous un autre nom, relu jusqu'au bout, puis renommé. En cas d'échec, le code de sortie n'est pas 0, rien n'est ajouté et rien n'est effacé.
- Elle garde les 30 dernières quotidiennes et les 12 dernières mensuelles, par leur nombre et non par leur âge, et ne touche à aucun autre fichier. Prévoir donc 42 fois la place d'une sauvegarde.
- Le fichier contient des noms de personnes et leur travail : seul le compte qui lance le script peut le lire. Les jetons des travaux longs n'y sont pas.
- Deux sauvegardes à la fois : la seconde s'arrête. Après une coupure de la machine en pleine sauvegarde, elle s'arrête aussi, et dit quel dossier `.lock` retirer.

La lancer chaque nuit, avec un compte qui a droit à Docker, par exemple dans `/etc/cron.d/mapstudio` :

```
MAILTO=exploitation@organisation.example
15 2 * * * mapstudio sh /opt/mapstudio/deploy/backup.sh /sauvegardes/mapstudio
```

**Être prévenu quand le code n'est pas 0**, et **copier le dossier hors de la machine** avec le système de sauvegarde en place : sans cette copie, une panne de disque emporte tout.

### Essai de chaque trimestre

Reprendre un fichier depuis la copie hors de la machine, puis :

```sh
sh deploy/restore.sh check 2026-12-24.dump.gz
```

Le fichier est restauré en entier dans une base à part, `mapstudio_check`, ses lignes sont comptées table par table, puis cette base est effacée. Le service continue, et les données présentes ne sont pas touchées. L'essai demande, sur le disque de la base, la place du fichier décompressé et 1 Go ; il s'arrête avant de commencer si elle manque. S'il a été coupé net, `mapstudio_check` reste et l'essai suivant le dit. Vérifier qu'aucun autre n'est en cours, puis l'effacer :

```sh
docker compose -f deploy/compose.yaml exec -T database dropdb --username mapstudio mapstudio_check
```

### Restaurer

```sh
sh deploy/restore.sh replace 2026-12-24.dump.gz
```

**Tout ce qui est dans la base est remplacé par le contenu du fichier.** Le script restaure d'abord le fichier à côté : un fichier tronqué, altéré ou illisible est refusé sans rien arrêter. Il dit ensuite combien de lignes il va effacer et demande de taper le nom de la base ; `--yes` s'en passe. Alors seulement il arrête le service, échange les deux bases, redémarre le service, attend `/health` et efface les anciennes données. Un service déjà arrêté le reste.

Si seul le rendu est arrêté, le script le dit : la restauration est faite et le service lit la base, mais les anciennes données sont gardées. Démarrer le rendu suffit : `docker compose -f deploy/compose.yaml up -d render`.

Si le service ne revient pas, les anciennes données sont encore dans la base `mapstudio_replaced`, que le `replace` suivant effacera. Pour les reprendre :

```sh
docker compose -f deploy/compose.yaml stop server
docker compose -f deploy/compose.yaml exec -T database psql --username mapstudio --dbname postgres --set ON_ERROR_STOP=1 <<'SQL'
alter database mapstudio rename to mapstudio_check;
alter database mapstudio_replaced rename to mapstudio;
drop database mapstudio_check;
SQL
docker compose -f deploy/compose.yaml start server
```

Sur une machine neuve : démarrer la composition, avec une image au moins aussi récente que la sauvegarde, puis `replace`.

## Montée de version et retour arrière

Le service met la base à jour à son démarrage : tout ou rien, et un seul service à la fois. Avant chaque montée de version, sauvegarder dans un dossier à part, que ni la sauvegarde de la nuit ni celle de l'étape 2 ne remplacent :

```sh
mkdir -p /sauvegardes/mapstudio/avant-mise-a-jour
sh deploy/backup.sh /sauvegardes/mapstudio/avant-mise-a-jour
```

Puis prendre la nouvelle version du dépôt, garder `deploy/.env`, y ajouter les variables nouvelles de `.env.example`, et reconstruire. Noter d'abord le commit présent, `git rev-parse HEAD` : le retour arrière en a besoin.

```sh
git switch main    # après un retour arrière, le dépôt n'est plus sur une branche
git pull
docker compose -f deploy/compose.yaml up --build --detach
```

Si le dépôt a changé d'hébergeur, donner d'abord sa nouvelle adresse : `git remote set-url origin <adresse>`.

Après chaque montée de version, depuis un poste qui a Node (version de `.nvmrc`) et qui passe par la même adresse que les personnes :

```sh
node scripts/check-deployment.mjs https://mapstudio.example
```

Ce contrôle ne fait que lire, sans session : `/health`, attendu une minute au plus, la politique de sécurité, chaque fichier de la page d'accueil, et `/api/settings`, qui doit rester fermé. En cas de défaut, le code de sortie est 1, chaque défaut est nommé et les étapes ci-dessous sont rappelées. Si le certificat vient d'une autorité interne, donner son fichier dans `NODE_EXTRA_CA_CERTS`.

Une ancienne image refuse de démarrer sur une base plus récente (« previously executed migration … is missing »). Il y a deux façons de revenir en arrière.

**Restaurer la sauvegarde d'avant** rend tout comme avant, et perd le travail fait depuis. C'est la voie sûre : arrêter le service, sauvegarder le présent dans un autre dossier, restaurer, puis démarrer l'ancienne image.

```sh
docker compose -f deploy/compose.yaml stop server
mkdir -p /sauvegardes/mapstudio/avant-retour
sh deploy/backup.sh /sauvegardes/mapstudio/avant-retour
sh deploy/restore.sh replace /sauvegardes/mapstudio/avant-mise-a-jour/daily/2026-12-24.dump.gz
git checkout <commit d'avant>
docker compose -f deploy/compose.yaml up --build --detach
```

**Défaire les migrations** garde les infographies, mais **l'ancienne version peut ne plus ouvrir celles que la nouvelle a enregistrées** : elle dit alors « MapStudio ne répond pas », et son journal `too-recent`. Une version d'avant les pages multiples n'en montre que la première, et remplace un habillage de l'organisation par le sien ; les autres pages et ce choix restent enregistrés. Dans cet ordre :

1. Arrêter le service : `docker compose -f deploy/compose.yaml stop server`.
2. Sauvegarder dans un **autre** dossier, comme `/sauvegardes/mapstudio/avant-retour` : `down` perd ce que contenaient les colonnes et les tables qu'il retire.
3. Avec la **nouvelle** image, une fois par migration ajoutée depuis l'ancienne version, que donne `git diff --name-only --diff-filter=A <commit d'avant> -- packages/server/src/migrations` ; s'il ne donne rien, passer à l'étape 4 :

   ```sh
   docker compose -f deploy/compose.yaml run --rm server node src/migrate.ts down
   ```

4. Démarrer l'ancienne image : `git checkout <commit d'avant>`, puis `docker compose -f deploy/compose.yaml up --build --detach`.

Défaire `0002-exports` efface la trace des exports. Défaire `0003-catalogue` efface tout le catalogue, versions comprises : les infographies ne trouvent plus leurs indicateurs. **Après avoir défait `0003-catalogue`, restaurer la sauvegarde avant de publier quoi que ce soit.** Sinon, la montée de version suivante remplit de nouveau le catalogue depuis `INDICATORS_FILE`, et les numéros de version repartent de ceux du fichier : publier un autre `repairs@2` changerait sans rien dire les infographies qui lisaient l'ancien. Ne jamais publier sur un catalogue rempli de nouveau. Défaire `0004-assets` efface toutes les images de tout le monde. Défaire `0005-map-styles` efface tous les styles enregistrés, partagés ou non ; les infographies gardent leur copie. Les règles des couches restent dans le catalogue, mais une version du service qui ne les connaît pas ne les applique plus : **elle laisse exporter les couches protégées**. Défaire `0006-assistant-changes` oublie quelles modifications l'assistant avait proposées. Défaire `0007-counters` efface les mesures anonymes, `0008-quotas` les quotas réglés. Défaire la migration `editions` efface toutes les éditions figées et leurs fichiers ; défaire la migration `files`, toutes les copies d'export. Défaire la migration `audit` efface le journal d'audit et remet à zéro le compte des exports du jour, et `notifications` les notifications. Défaire `bin` ne perd aucun travail : une ancienne image n'efface rien, et la montée de version suivante redonne 30 jours à toute la corbeille. Défaire `job-grants` fait échouer les travaux en cours. Défaire `assistant-calls` efface la trace des appels à l'assistant. Défaire `0015-definition-shares` efface les partages. Défaire `0019-people` oublie qui a seulement ouvert MapStudio : ces personnes reviennent à leur prochaine ouverture. Défaire `0020-models` efface tous les modèles ; les infographies qui en viennent restent. Défaire `0021-series` efface les séries, pas leurs infographies. Défaire `jobs` efface les travaux longs, en cours ou terminés, mais pas les fichiers qu'ils ont faits. **Ne jamais défaire `0001-definitions`** sur une base utilisée : toutes les infographies seraient effacées. Si `down` ne suffit pas, restaurer la sauvegarde d'avant, comme ci-dessus.

## Contrôles hors de la CI

Ces contrôles lisent de vrais serveurs, avec des secrets du dépôt (« Settings », « Secrets and variables », « Actions »). Ils sont facultatifs. Leurs journaux sont publics si le dépôt l'est : ils ne montrent ni adresse, ni donnée.

| Secret | Contrôle | Format |
| --- | --- | --- |
| `NIGHTLY_PORTAL_URL`, `NIGHTLY_REQUESTS` | Chaque nuit : un serveur ArcGIS répond encore sous la forme attendue | En tête de `scripts/nightly.mjs` |
| `MISTRAL_API_KEY` | Lancé à la main : mesure d'un modèle (voir « [Mesurer un modèle](#mesurer-un-modèle) ») | La clé |
| `NIGHTLY_MAPS` | Chaque nuit : des cartes dessinées à l'écran et imprimées par de vrais services publics, puis comparées. Dix impressions au plus. Sans ce secret, rien n'est mesuré, et le contrôle le dit | En tête de `scripts/nightly-maps.mjs` |

## Images publiées

Après chaque fusion sur `main`, la CI publie les images qu'elle vient de tester, étiquetées par le SHA complet du commit : `mapstudio-server` et `mapstudio-render`. Elle ne publie que des images sans les cartes : une autre met le job en échec tant que l'[ADR-74](../docs/adr/0074-map-sdk-redistribution.md) n'autorise pas la publication du SDK. Elle ne crée jamais de paquet et ne publie rien tant que l'API ne confirme pas que les deux existent et sont privés ; le résumé de l'exécution dit pourquoi.

**Avant la première publication**, le propriétaire, dans cet ordre :

1. Rend le dépôt privé. C'est indispensable avant que le SDK ArcGIS n'entre dans les images : un dépôt public qui a accès à un paquet privé [peut l'ouvrir à ses forks](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#ensuring-workflow-access-to-your-package).
2. Crée les deux paquets à la main, car un paquet créé par un workflow [hérite de la visibilité du dépôt](https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions#default-permissions-and-access-settings-for-packages-modified-through-workflows), et un paquet public [ne redevient jamais privé](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#configuring-visibility-of-packages-for-your-personal-account). Il faut un jeton classique à expiration courte, créé par [ce lien](https://github.com/settings/tokens/new?scopes=write:packages) : cocher `write:packages` dans l'interface ajoute aussi `repo`. Le révoquer ensuite.

   ```sh
   docker login ghcr.io --username <compte>    # le jeton est demandé
   for name in mapstudio-server mapstudio-render; do
     tar --create --files-from /dev/null | docker import - "ghcr.io/<compte>/$name:empty"
     docker push "ghcr.io/<compte>/$name:empty"
   done
   docker logout ghcr.io
   ```

3. Dans « Package settings » de chaque paquet, vérifie qu'il est privé, puis ajoute ce dépôt sous « Manage Actions access » avec le rôle « Write ».

**Si les paquets sont créés alors que le dépôt est encore public**, la première publication peut rendre `main` rouge et bloquer les suivantes : un envoi par un workflow [relie le paquet au dépôt](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#pushing-container-images), et le paquet [pourrait hériter de ses lecteurs](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#about-inheritance-of-access-permissions). Rendre alors le dépôt privé, ou [délier le paquet](https://docs.github.com/en/packages/learn-github-packages/connecting-a-repository-to-a-package#unlinking-a-repository-from-a-package-on-github) : « Package settings », section « Repository source », icône de corbeille.

**Non vérifié** : GitHub ne dit pas si le jeton du workflow peut lire la visibilité d'un paquet privé. « not found, or hidden from this token » est normal tant que les paquets n'existent pas. S'ils existent, ce jeton ne les voit pas : revoir l'étape 3 ; si le message persiste, la publication reste coupée et il faudra un autre jeton.

Relancer le job reconstruit les images et les remplace sous la même étiquette : pour une référence immuable, déployer par empreinte (`mapstudio-server@sha256:…`).

**Tirer une image sur un serveur.** Créer un jeton classique limité à `read:packages`, avec une date d'expiration, pour un compte qui peut lire les paquets :

```sh
docker login ghcr.io --username <compte> --password-stdin < fichier-du-jeton
docker pull ghcr.io/<compte>/mapstudio-server:<sha du commit>
docker logout ghcr.io    # sinon le jeton reste en clair dans ~/.docker/config.json
```
