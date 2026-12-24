# Composition

Trois conteneurs : le service, le rendu et PostgreSQL. Il faut Docker 28 ou plus récent.

```sh
cp deploy/.env.example deploy/.env    # puis choisir DATABASE_PASSWORD
docker compose -f deploy/compose.yaml up --build --detach
node scripts/smoke.mjs                # contrôle de bout en bout ; arrête et fige un instant chaque conteneur
```

Le service n'écoute que sur l'interface locale : un proxy inverse, qui gère TLS, le publie.

## Isolation

- **Réseau.** Le rendu ne joint que le service, et PostgreSQL n'est joint que par lui : deux réseaux internes distincts. Le mode `isolated` retire aussi l'adresse de l'hôte sur ces réseaux, qu'un réseau interne laisse sinon accessible.
- **Processus.** Aucun n'est root. Partout : système de fichiers en lecture seule, aucune capacité, `no-new-privileges`.
- **Bac à sable de Chromium.** Il reste actif. Il crée ses propres espaces de noms, ce que le profil seccomp par défaut de Docker refuse. `chromium-seccomp.json` est le profil de Docker 28.0.4, sans les règles liées à une capacité, avec trois appels de plus : `chroot`, `clone` et `unshare`. Sans bac à sable, Chromium refuse de démarrer et `/health` répond 503. À chaque montée de version de Docker, comparer de nouveau ce fichier au profil par défaut.

## Données

Depuis PostgreSQL 18, les données sont dans un dossier par version majeure : le volume se monte sur `/var/lib/postgresql`, pas sur `/var/lib/postgresql/data`. `DATABASE_PASSWORD` n'est lu qu'à la création du volume ; ensuite, changer aussi le mot de passe dans PostgreSQL.

## Images publiées

Après chaque fusion sur `main`, la CI publie les images qu'elle vient de tester, étiquetées par le SHA complet du commit : `mapstudio-server` et `mapstudio-render`. Elle ne crée jamais de paquet et ne publie rien tant que l'API ne confirme pas que les deux existent et sont privés ; le résumé de l'exécution dit pourquoi.

**Avant la première publication**, le propriétaire crée les deux paquets à la main. Un paquet créé par un workflow [hérite de la visibilité du dépôt](https://docs.github.com/en/packages/managing-github-packages-using-github-actions-workflows/publishing-and-installing-a-package-with-github-actions#default-permissions-and-access-settings-for-packages-modified-through-workflows), et un paquet public [ne redevient jamais privé](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#configuring-visibility-of-packages-for-your-personal-account).

1. Créer un jeton classique limité à `write:packages`, à expiration courte.
2. Envoyer une image vide dans chaque paquet :

   ```sh
   docker login ghcr.io --username <compte>    # le jeton est demandé
   for name in mapstudio-server mapstudio-render; do
     tar --create --files-from /dev/null | docker import - "ghcr.io/<compte>/$name:empty"
     docker push "ghcr.io/<compte>/$name:empty"
   done
   docker logout ghcr.io
   ```

3. Dans « Package settings » de chaque paquet, vérifier qu'il est privé, puis ajouter ce dépôt sous « Manage Actions access » avec le rôle « Write ».
4. Ne pas relier le paquet au dépôt : [il hériterait de ses lecteurs](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#about-inheritance-of-access-permissions), et la CI ne publierait rien.
5. Révoquer le jeton.

**Avant que le SDK ArcGIS n'entre dans les images**, rendre le dépôt privé, ou laisser la publication coupée en retirant l'accès du dépôt aux paquets : un dépôt public qui a accès à un paquet privé [peut l'ouvrir à ses forks](https://docs.github.com/en/packages/learn-github-packages/configuring-a-packages-access-control-and-visibility#ensuring-workflow-access-to-your-package).

**Tirer une image sur un serveur.** Créer un jeton classique limité à `read:packages`, avec une date d'expiration, pour un compte qui peut lire les paquets :

```sh
docker login ghcr.io --username <compte> --password-stdin < fichier-du-jeton
docker pull ghcr.io/<compte>/mapstudio-server:<sha du commit>
docker logout ghcr.io    # sinon le jeton reste en clair dans ~/.docker/config.json
```
