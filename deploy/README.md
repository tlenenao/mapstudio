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
