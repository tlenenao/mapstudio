# Composition

Trois conteneurs : le service, le rendu et PostgreSQL. Il faut Docker 28 ou plus récent.

```sh
cp deploy/.env.example deploy/.env    # puis renseigner chaque variable
docker compose -f deploy/compose.yaml up --build --detach
node scripts/smoke.mjs                # contrôle de bout en bout ; arrête et fige un instant chaque conteneur
```

`smoke.mjs` sauvegarde aussi la base, l'efface et la restaure : jamais sur une installation en service.

Le service n'écoute que sur l'interface locale : un proxy inverse, qui gère TLS, le publie. Le régler pour qu'il reçoive chaque corps en entier avant de le transmettre (`proxy_request_buffering on` pour nginx, sa valeur par défaut) : des clients lents ne retiennent alors ni les 30 Mo de corps que le service accepte à la fois, ni les deux places d'export, dont le corps va jusqu'à 40 Mo chacun. Il faut donc laisser passer des corps de 40 Mo (`client_max_body_size 40m`) et attendre la réponse d'un export plus de 75 s (`proxy_read_timeout 90s`). Il doit aussi prendre la réponse sans attendre le navigateur (`proxy_buffering on`, la valeur par défaut de nginx) : un fichier d'export ou une image qui n'est pas pris en 60 s perd sa connexion. Le proxy doit aussi laisser passer `Accept-Encoding` vers le service et `Content-Encoding` vers le navigateur : le service envoie des fichiers déjà compressés. Les réponses de l'API, elles, ne le sont pas, et les réglages peuvent dépasser 1 Mo avec un long catalogue : les faire compresser par le proxy (`gzip on; gzip_types application/json;` pour nginx).

## Réglages

`deploy/.env.example` décrit chaque variable. Une valeur refusée arrête le service au démarrage : `docker compose -f deploy/compose.yaml logs server` nomme la variable, jamais sa valeur. `PORTAL_URL` et `TRUSTED_URLS` commencent par `http://` ou `https://` en minuscules, puis un nom d'hôte ou une adresse IPv4 : la politique de sécurité ne sait pas écrire une adresse IPv6. Écrire l'adresse finale de chaque serveur : l'application ne suit aucune redirection, qui emporterait le jeton de la personne vers une adresse non prévue.

`INDICATORS_FILE` et `DEPLOYMENT_FILE` sont des chemins **dans** le conteneur. Monter ces fichiers par un second fichier de composition, passé après le premier avec `-f` :

```yaml
services:
  server:
    volumes:
      - /chemin/deployment.json:/etc/mapstudio/deployment.json:ro
      - /chemin/indicators.json:/etc/mapstudio/indicators.json:ro
```

`DEPLOYMENT_FILE` porte ce que le catalogue ne porte pas : les zonages, les licences proposées et celle par défaut, la projection des petites cartes (son numéro ArcGIS), la charte et le réglage des cartes (`maps`). Ce fichier n'a pas de versions : quand les infographies utiliseront les dénominateurs d'un zonage, en changer un ici changera aussi celles qui existent. Partir de [`deployment.example.json`](deployment.example.json), qui décrit un atelier fictif. Chaque partie est facultative. Une erreur arrête le service au démarrage et le journal dit où elle est : `DEPLOYMENT_FILE: invalid at zonings.0.parent.zoning: no such zoning`.

`maps` a quatre parties :

| Partie | Ce qu'elle règle |
| --- | --- |
| `printUrl` | l'adresse du service d'impression, qui doit être sous l'une des adresses de `TRUSTED_URLS` : il reçoit le jeton de la personne. `null` : celui de l'organisation |
| `basemap` | l'identifiant de la carte web dont le fond est proposé d'abord. `null` : aucun |
| `labelFonts` | les polices des étiquettes, installées sur le serveur d'impression **et** servies au navigateur. Vide : pas d'étiquettes |
| `freeColors` | `true` : chacun choisit ses couleurs, et peut écrire un style à la main pour une couche sans règle |

`PRINTER_ICC_FILE` est le profil ICC, en quatre encres, que demande l'imprimeur. Vide, le PDF pour un imprimeur utilise FOGRA39 (papier couché). C'est un chemin dans le conteneur du **rendu** :

```yaml
services:
  render:
    volumes:
      - /chemin/imprimeur.icc:/etc/mapstudio/imprimeur.icc:ro
```

Les tons directs d'une carte importée deviennent les quatre encres du profil : leur teinte peut changer un peu. Si une teinte doit être exacte, la donner en quatre encres dans la carte. Un dégradé dans un ton direct noir passe lui aussi en quatre encres, et non en noir seul.

Un profil illisible, ou qui n'est pas celui d'un imprimeur en quatre encres, n'arrête pas le rendu : seuls ces exports échouent, et `docker compose -f deploy/compose.yaml logs render` dit pourquoi. L'application contrôle une partie seulement de ce que demande PDF/X-4 : faire valider le premier fichier par l'imprimeur avant de compter dessus.

La liste des territoires d'un zonage est lue une fois par ouverture de l'application. Un territoire recodé, renommé ou supprimé dans la couche pendant ce temps n'est vu qu'après un rechargement de la page.

## Cartes

L'image se construit par défaut **sans les cartes** (`MAP_RESOURCES=absent`), et l'image publiée est toujours ainsi : le droit de redistribuer le SDK des cartes n'est pas établi ([ADR-74](../docs/adr/0074-map-sdk-redistribution.md)).

Pour les avoir, mettre `MAP_RESOURCES=included` dans `deploy/.env`, puis construire l'image ici, avec `up --build`. **En choisissant `included`, vous téléchargez `@arcgis/core` et le mettez dans votre image sous votre propre accord-cadre avec Esri, dont vous acceptez les conditions** ; vous acceptez aussi la licence d'amCharts, qui vient avec. Ne transmettez cette image à personne sans avoir vérifié que votre accord le permet. Les mentions sont dans `/usr/share/doc/mapstudio/licenses.txt`, et aussi sous `/sdk/LICENSE.md` pour Esri et `/sdk/amcharts5/LICENSE` pour amCharts. L'image pèse une cinquantaine de mégaoctets de plus et demande une à deux minutes de construction de plus. Prévoir 1,5 Go de mémoire libre pour la construire.

## Catalogue

Les sujets, les indicateurs, les habillages et les règles des couches sont dans la base, par versions : publier écrit une nouvelle version et garde les anciennes dans la base. `INDICATORS_FILE` ne sert qu'à remplir un catalogue vide, au démarrage et en une fois. Ensuite, le service ne le lit plus : modifier le fichier ne change rien.

Une infographie lit toujours la version exacte de ses indicateurs, même ancienne ou retirée. Publier une version d'un indicateur ou le retirer ne change donc aucune infographie existante : seuls les nouveaux blocs prennent la dernière version, celle que l'application connaissait à l'ouverture de l'onglet, et retirer un indicateur cesse seulement de le proposer. Un `INDICATORS_FILE` peut contenir plusieurs versions d'un même identifiant.

**Ne pas déployer pour l'instant avec un indicateur qui a un seuil (`disclosureThreshold`).** Le masquage est jugé bloc par bloc : une valeur masquée dans un bloc peut se retrouver en combinant plusieurs blocs de la page, par exemple un total, ses autres groupes et une référence. MapStudio ne contrôle pas encore la page entière et n'avertit pas la personne qui la compose. Tant que ce contrôle n'existe pas, ne publier que des indicateurs dont toutes les valeurs peuvent être diffusées, avec `disclosureThreshold` à `null`.

**Changer `disclosureThreshold` ne corrige pas les infographies existantes** : chacune garde le seuil de la version qu'elle lit, jusqu'à ce qu'une personne choisisse la nouvelle version dans les réglages de chaque bloc.

**Ordre de mise à jour : le service d'abord, l'application ensuite.** L'image du service contient l'application : les mettre à jour ensemble suffit. Si l'application est servie à part, attendre que le nouveau service réponde : un service sans catalogue ferait passer les anciennes versions pour supprimées. Ne rien publier ni retirer avant que les deux soient en place, et recharger les onglets restés ouverts : l'ancienne application ne connaît que la dernière version de chaque indicateur non retiré.

Un nouveau bloc prend le premier indicateur dans l'ordre des identifiants, et non plus dans celui du fichier. Au plus 100 dimensions et 100 niveaux de zonage par indicateur, 100 zonages, 100 licences, et 100 dénominateurs par zonage.

Deux groupes du Portal donnent le droit de publier. Leur identifiant est dans l'adresse de la page du groupe, après `id=`.

| Réglage | Ses membres publient |
| --- | --- |
| `ADMIN_GROUP_ID` | les habillages, les règles des couches, les sujets et les indicateurs |
| `DATA_GROUP_ID` | les sujets et les indicateurs |

Un réglage vide ne donne ce droit à personne. Choisir des groupes où l'on entre **sur invitation seulement** : dans un groupe ouvert, chacun se donnerait le droit en le rejoignant. Toute personne connectée lit le catalogue.

## Cartes

Une règle de couche dit ce qui est permis pour une couche : types de style, palettes, tailles, champs. Elle signe aussi les indicateurs dont cette couche peut montrer les lignes, alors qu'ils cachent leurs petits nombres (`disclosureThreshold`). **Sans signature, une couche lue par un tel indicateur ne peut être ni ajoutée à une infographie existante, ni exportée.** Créer, copier ou restaurer une infographie qui la contient reste possible, pour ne perdre aucun travail : c’est son export qui est refusé. La couche y reste visible à l'écran pour qui en a déjà le droit dans le Portal. Masquer ou retirer une couche devenue protégée s'enregistre toujours ; seulement masquée, elle arrête encore l'export. Une seule règle proposée par adresse ; `MapServer` et `FeatureServer` ont chacun la leur.

Le service lit les cartes web avec le jeton de la personne. À l'enregistrement, il garde ce qu'il a vu 5 minutes et ne juge que ce qui change dans une carte ; à l'export, il relit les cartes et juge toutes les couches et le fond, une image de carte étant jugée comme son service entier. Une couche dont il ne reconnaît pas la forme, ou connue seulement par son élément du Portal, est refusée dès qu'un indicateur protège une couche. Font exception les dessins et les WMS enregistrés dans un élément : le service lit aussi cet élément. Il en lit 10 par carte : au-delà, les couches restent inconnues. Une carte de plus de 2 Mo, 300 couches, 1 000 adresses ou 50 000 valeurs n'est pas lue : si un indicateur protège une couche, l'ajouter ou l'exporter est refusé, et MapStudio dit de l'alléger dans le Portal. Le service garde aussi cette réponse 5 minutes à l'enregistrement. Une page montre 4 cartes au plus. Seule la révision présente s'exporte : pour une version nommée, la restaurer d'abord. Une règle durcie laisse donc écrire, et arrête l'export suivant. Le service lit une carte à la fois par personne, et reçoit 3 réponses du Portal à la fois en tout ; une demande qui attend son tour plus de 10 secondes compte comme un Portal muet. Si le Portal ne montre pas la carte, l'enregistrement passe ; l'export n'est refusé que si un indicateur protège une couche. Si un indicateur du catalogue ne peut plus être lu, aucune carte n'est exportée : le journal nomme l'entrée, à corriger par une nouvelle version. Une infographie qui lit une version d'indicateur absente du catalogue n'exporte pas ses cartes non plus.

Retirer un indicateur n'ouvre pas sa couche : il la protège encore. Pour l'ouvrir, signer la règle de la couche, ou publier une version de l'indicateur sans seuil.

Quand le seuil ou la source d'un indicateur change, `GET /api/signatures` donne à un membre d'`ADMIN_GROUP_ID` les signatures à revoir.

**Ce que le service ne voit pas** : une couche protégée publiée sous un autre nom de serveur, par un autre service ou par un relais sur un autre serveur, une table seulement citée par une carte web, et des tuiles vectorielles (`VectorTileServer`) préparées à partir d'elle. Ne pas en publier.

Un style enregistré pour une couche n'est vu que de son auteur, et des membres des groupes du Portal avec qui il le partage. Une infographie garde sa propre copie : retirer un style ne change aucune infographie.

## Accès

Le service demande au Portal à qui est un jeton, et garde la réponse 5 minutes. Un jeton révoqué ou un compte désactivé ouvre donc encore ses infographies pendant 5 minutes au plus ; redémarrer le service l'arrête aussitôt. Il en va de même du droit de publier d'une personne retirée de son groupe, et des styles partagés avec ce groupe. Les données ArcGIS ne sont pas concernées : ArcGIS contrôle le jeton à chaque requête. Le nom d'utilisateur est comparé tel que le Portal le donne : un compte renommé, même pour une majuscule, est une autre personne.

## Isolation

- **Réseau.** Le rendu ne joint que le service, et PostgreSQL n'est joint que par lui : deux réseaux internes distincts. Le mode `isolated` retire aussi l'adresse de l'hôte sur ces réseaux, qu'un réseau interne laisse sinon accessible.
- **Processus.** Aucun n'est root. Partout : système de fichiers en lecture seule, aucune capacité, `no-new-privileges`.
- **Bac à sable de Chromium.** Il reste actif. Il crée ses propres espaces de noms, ce que le profil seccomp par défaut de Docker refuse. `chromium-seccomp.json` est le profil de Docker 28.0.4, sans les règles liées à une capacité, avec trois appels de plus : `chroot`, `clone` et `unshare`. Sans bac à sable, Chromium refuse de démarrer et `/health` répond 503. À chaque montée de version de Docker, comparer de nouveau ce fichier au profil par défaut.

## Images

Chaque personne dépose 200 images et 200 Mo au plus. Le nombre d'images n'est pas réglable ; les Mo le sont (voir « Quotas »), que la base garde. Pour 15 personnes, prévoir 3 Go dans le volume, et autant dans chaque sauvegarde : une image est déjà compressée. Le service n'en efface aucune pour l'instant, même celle que plus aucune infographie n'utilise ; le nettoyage automatique viendra avec la phase 4.

Voir la place que prend chaque personne :

```sh
docker compose -f deploy/compose.yaml exec -T database psql --username mapstudio <<'SQL'
select owner, count(*), pg_size_pretty(sum(octet_length(bytes))) from assets group by owner order by owner;
SQL
```

Quand une personne a atteint sa limite, MapStudio lui dit laquelle, et de prévenir la personne qui le gère. Pour les Mo, relever `storage-mb` suffit (voir « Quotas »). Pour les 200 images, ou si le disque manque de place, il reste à effacer **toutes** ses images : ses infographies les perdent, et elle devra redéposer celles qu'elle veut garder. Sauvegarder d'abord (voir « Sauvegardes »), puis écrire le nom tel que la première commande le donne :

```sh
docker compose -f deploy/compose.yaml exec -T database psql --username mapstudio --variable owner='nom.utilisateur' <<'SQL'
delete from assets where owner = :'owner';
SQL
```

PostgreSQL réutilise ensuite cette place, mais le volume ne rétrécit pas. Les images effacées restent dans les sauvegardes déjà faites.

## Ghostscript

L'image de rendu contient le binaire officiel de [Ghostscript 10.08.1](https://github.com/ArtifexSoftware/ghostpdl-downloads/releases/tag/gs10081), non modifié, sous licence [AGPL v3](https://www.gnu.org/licenses/agpl-3.0.html). Seule l'architecture amd64 est publiée, et l'éditeur qualifie cette version Linux d'expérimentale. Elle utilise libXt, libX11, libcups, libstdc++, libgcc et glibc (2.38 ou plus récente) de l'image Playwright : après tout changement de cette image, le contrôle de bout en bout doit passer. Qui transmet l'image transmet ce binaire : la licence demande d'y joindre son texte (section 4) et d'indiquer où trouver le code source (section 6). Les deux sont dans l'image, sous `/usr/local/share/doc/ghostscript/10.08.1/`. À chaque montée de version, changer ensemble l'archive, sa somme SHA-512, l'adresse du code source et `scripts/licenses.mjs`.

L'inventaire de ce que le projet ajoute (paquets npm, polices, données et Ghostscript), avec les licences, est dans les deux images. Il ne couvre pas les images de base : le système, Node et Chromium gardent leurs propres notices. Fichier : `/usr/share/doc/mapstudio/licenses.txt`.

## Données

Depuis PostgreSQL 18, les données sont dans un dossier par version majeure : le volume se monte sur `/var/lib/postgresql`, pas sur `/var/lib/postgresql/data`. `DATABASE_PASSWORD` n'est lu qu'à la création du volume ; ensuite, changer aussi le mot de passe dans PostgreSQL.

## Quotas

Sans réglage, une personne fait 30 exports par jour et dépose 200 Mo d'images. Avec le droit `settings`, `GET /api/quotas` montre les réglages et `PUT /api/quotas` en change un : `{"username": "", "kind": "exports", "value": 10}` pour tout le monde, le même avec un nom pour une seule personne, dont le réglage passe avant. Genres : `exports` et `storage-mb`. Zéro interdit, `null` retire le réglage. Le nombre d'images, 200 par personne, n'est pas réglable. Baisser un quota n'efface rien. Le service accepte un nom inconnu du Portal : vérifier son écriture. Monter `storage-mb` agrandit la base et chaque sauvegarde.

## Assistant

Il est **éteint par défaut**, et rien à l'écran n'en parle alors. `ASSISTANT=on` dans `deploy/.env` l'ouvre, avec des réponses enregistrées : aucun modèle, aucun réseau. Pour un vrai modèle, choisir `ASSISTANT_PROVIDER` :

| Fournisseur | Ce qu'il demande | Pour quoi |
| --- | --- | --- |
| `simulated` | rien | essayer l'écran |
| `ollama` | `ASSISTANT_URL`, `ASSISTANT_MODEL` | un modèle dans un conteneur voisin, sous un nom sans point |
| `mistral-free` | `ASSISTANT_KEY`, et l'adresse du Portal dans `ASSISTANT_OPEN_PORTALS` | un essai, avec un Portal dont tout le contenu est public |
| `production` | `ASSISTANT_URL` en `https://`, `ASSISTANT_MODEL`, `ASSISTANT_KEY`, `ASSISTANT_AGREEMENT=signed` | l'usage réel |

**Avant `production`**, signer avec le fournisseur un accord de sous-traitance qui dit où les données sont traitées, combien de temps elles sont gardées, et qu'elles n'entraînent aucun modèle. La personne qui l'a signé écrit alors `signed`.

Ce qui part au fournisseur : la demande telle que la personne l'écrit, les derniers échanges, la composition de la page, et **les textes du catalogue écrits par l'administrateur** (noms des sujets, des dimensions et des thèmes, noms et définitions des indicateurs), avec des noms de territoires. Ne rien écrire de confidentiel dans ces textes. Ne partent ni les textes de la page, ni les chiffres. Ne partent ni le jeton, ni le nom de la personne : le service n'a pas de champ pour eux, et refuse une demande où un jeton a été collé.

La clé est un secret : elle vit dans `deploy/.env`, que Git ignore, et le service ne l'écrit dans aucun message.

Une personne fait 200 appels par jour (`ASSISTANT_PER_DAY`), un à la fois, et le service dix en tout. Une demande prend quatre appels au plus. Le fournisseur peut recevoir jusqu'à trois requêtes pour un appel, quand il est occupé ou refuse le schéma : poser aussi une limite de dépense chez lui.

La table `assistant_calls` garde 90 jours, par appel : la personne, le fournisseur, le modèle, l'issue, le nombre de jetons du modèle et la durée. **Aucun texte**, ni demande, ni réponse. Les lignes plus anciennes partent à l'appel suivant. Un proxy ne doit pas retenir la réponse : le service envoie `X-Accel-Buffering: no`, que nginx suit.

## Mesures anonymes

La table `counters` garde, par jour, combien de fois chaque durée est tombée dans chaque tranche, et combien d'erreurs chaque type d'écran a eues, pendant 400 jours : ni personne, ni adresse, ni heure, ni infographie. Le journal du service garde en plus le fichier, la ligne et la colonne de l'erreur dans le code de l'application, jamais son message, avec 100 lignes par heure au plus.

`GET /api/ops`, avec le droit `settings`, résume les 30 derniers jours : le temps des actions et des exports, la part qui tient son budget, les échecs comptés par genre, les exports en cours et la taille de la base. Une personne qui annule un export, ou qui a épuisé ceux du jour, n'est pas un échec. Un service arrêté ne répond pas : `/health` est à interroger depuis une autre machine.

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

Après chaque montée de version, depuis un poste qui a Node (version de `.nvmrc`) et qui passe par la même adresse que les personnes :

```sh
node scripts/check-deployment.mjs https://mapstudio.example
```

Ce contrôle ne fait que lire, sans session : `/health`, attendu une minute au plus, la politique de sécurité, chaque fichier de la page d'accueil, et `/api/settings`, qui doit rester fermé. En cas de défaut, le code de sortie est 1, chaque défaut est nommé et les étapes ci-dessous sont rappelées. Si le certificat vient d'une autorité interne, donner son fichier dans `NODE_EXTRA_CA_CERTS`.

Une ancienne image refuse de démarrer sur une base plus récente (« previously executed migration … is missing »). Pour revenir en arrière, dans cet ordre :

1. Arrêter le service : `docker compose -f deploy/compose.yaml stop server`.
2. Sauvegarder dans un **autre** dossier, comme `/sauvegardes/mapstudio/avant-retour` : `down` perd ce que contenaient les colonnes et les tables qu'il retire.
3. Avec la **nouvelle** image, une fois par migration ajoutée depuis l'ancienne version :

   ```sh
   docker compose -f deploy/compose.yaml run --rm server node src/migrate.ts down
   ```

4. Démarrer l'ancienne image.

Défaire `0002-exports` efface la trace des exports et remet à zéro le compte du jour. Défaire `0003-catalogue` efface tout le catalogue, versions comprises : les infographies ne trouvent plus leurs indicateurs. **Après avoir défait `0003-catalogue`, restaurer la sauvegarde avant de publier quoi que ce soit.** Sinon, la montée de version suivante remplit de nouveau le catalogue depuis `INDICATORS_FILE`, et les numéros de version repartent de ceux du fichier : publier un autre `repairs@2` changerait sans rien dire les infographies qui lisaient l'ancien. Ne jamais publier sur un catalogue rempli de nouveau. Défaire `0004-assets` efface toutes les images de tout le monde. Défaire `0005-map-styles` efface tous les styles enregistrés, partagés ou non ; les infographies gardent leur copie. Les règles des couches restent dans le catalogue, mais une version du service qui ne les connaît pas ne les applique plus : **elle laisse exporter les couches protégées**. Défaire `0006-assistant-changes` oublie quelles modifications l'assistant avait proposées. Défaire `0007-counters` efface les mesures anonymes, `0008-quotas` les quotas réglés. **Ne jamais défaire `0001-definitions`** sur une base utilisée : toutes les infographies seraient effacées. Si `down` ne suffit pas, restaurer la sauvegarde d'avant la montée de version, service arrêté, puis démarrer l'ancienne image :

```sh
sh deploy/restore.sh replace /sauvegardes/mapstudio/avant-mise-a-jour/daily/2026-12-24.dump.gz
```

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
