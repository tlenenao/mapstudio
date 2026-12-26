# Adresse d'entrée

Une autre application, par exemple le widget de [`widget/`](../widget/README.md), ouvre la création d'une infographie par une adresse. Le code qui fait foi est [`packages/core/src/entry`](../packages/core/src/entry/entry.ts) : `entryUrl` l'écrit, `readEntry` la lit.

```text
https://mapstudio.example/new?v=1&layer=…&level=…&code=…&filter=…
```

Chaque valeur est encodée comme le fait `URLSearchParams`. L'adresse entière tient en 2 000 caractères.

| Paramètre | Valeur | Exemple, avant encodage |
| --- | --- | --- |
| `v` | Version du format : `1` | `v=1` |
| `layer` | Adresse d'une couche `FeatureServer` ou `MapServer`, avec son numéro, sans identifiants, requête ni fragment | `layer=https://portal.example/server/rest/services/Repairs/FeatureServer/0` |
| `level` | Identifiant d'un niveau de zonage, toujours avec `code` | `level=workshop` |
| `code` | Code de l'entité dans ce niveau, 40 caractères au plus | `code=01` |
| `filter` | Conditions en JSON, voir ci-dessous | `filter=[{"field":"kind","op":"in","values":["vélo"]}]` |

Tous sont facultatifs. `subject`, `period` et `format` appartiennent à l'écran de création, qui les lit lui-même. Une adresse complète :

```text
https://mapstudio.example/new?v=1&layer=https%3A%2F%2Fportal.example%2Fserver%2Frest%2Fservices%2FRepairs%2FFeatureServer%2F0&level=workshop&code=01
```

## Filtre

Dix conditions au plus, toutes réunies par ET. Des noms de champs et des valeurs, **jamais une clause SQL**.

| `op` | `values` | Exemple |
| --- | --- | --- |
| `in` | De 1 à 50 textes (200 caractères au plus) ou nombres | `{"field":"kind","op":"in","values":["vélo","outil"]}` |
| `between` | Deux nombres, du plus petit au plus grand, compris tous les deux | `{"field":"cost","op":"between","values":[10,50]}` |

Un filtre est pris **en entier ou pas du tout** : à moitié repris, il donnerait un chiffre faux sans que rien ne le montre. Une application qui a un filtre que ce format ne sait pas dire écrit `filter=`, sans valeur : `readEntry` le signale comme tout filtre écarté.

## Ce qui est écarté

`readEntry` ne lève jamais d'erreur. Ce qui est inconnu, faux ou donné deux fois est écarté ; le reste sert. `ignored` nomme les paramètres écartés, jamais leur valeur, 20 au plus :

| Nom | Sens |
| --- | --- |
| `layer`, `level`, `code`, `filter`, ou un nom inconnu | Ce paramètre seul est écarté ; `level` et `code` le sont ensemble |
| `v` | Autre version : rien n'est lu |
| `*` | Plus de 2 000 caractères : rien n'est lu |
| `?` | Un paramètre inconnu dont le nom n'est pas montrable |

## Ce que la création en fait

- La couche désigne les sujets dont un indicateur est publié dessus. Un seul : il est choisi. Plusieurs : eux seuls sont proposés d'abord. Aucun : création ordinaire, et l'écran le dit.
- Avec un seul sujet et un lieu connu, la création s'ouvre sur le choix du support.
- **Le filtre n'est pas encore repris** : il est écarté en entier. Chaque étape le dit, avec ce sur quoi portent les chiffres.

## Sécurité

N'importe qui peut fabriquer une telle adresse : elle propose un choix, elle n'ouvre aucun droit.

- **Aucun jeton, aucune identité.** `token` est écarté comme tout paramètre inconnu ; l'application demande sa propre connexion.
- **Aucune donnée personnelle.** Une adresse reste dans l’historique du navigateur et dans des journaux : ni nom, ni courriel, ni identifiant de personne, dans `code` comme dans `filter`. `readEntry` ne peut pas les reconnaître : c’est à l’application de ne pas les écrire. Le widget ne transmet le filtre que si son auteur l’a demandé.
- **L'hôte de `layer` n'est pas vérifié ici** : `core` ne connaît pas la configuration. Trois contrôles sont ailleurs :
  - l'écran de création (`packages/app/src/create/flow.ts`) écarte une couche hors du Portal et de `trustedUrls` ; il ne lui adresse jamais de requête, il la compare seulement à celles des indicateurs publiés ;
  - `createTokenGate` (`packages/data/src/runtime/token.ts`) ne donne le jeton qu'à ces mêmes adresses ;
  - `connect-src`, dans les en-têtes du service (`packages/server/src/security.ts`), empêche le navigateur de joindre un autre hôte.
- Un nom de champ a la forme d'un nom, mais rien ne dit ici qu'il existe : à l'accueil de vérifier champs et types sur la couche.
