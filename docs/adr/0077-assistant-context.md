# ADR-77 · Ce qui part vers le fournisseur de l'assistant, champ par champ

- **Statut** : acceptée ; précise [ADR-36](0036-data-protection-and-ai-oversight.md), [ADR-39](0039-tokenless-gateway.md) et [ADR-42](0042-pluggable-model-provider.md). Aucun fournisseur réel n'a encore été essayé.
- **Contexte** : l'assistant peut appeler un modèle hors de l'organisation. La personne qui signe l'accord avec ce fournisseur, et celles qui font la revue de protection des données et la revue de sécurité, ont besoin d'une liste exacte. Un modèle peut aussi se tromper, ou être détourné par un texte qu'il lit.
- **Décision** : le navigateur compose le contexte, le service le vérifie, et rien d'autre ne part. Le schéma est fermé : un champ de plus fait refuser toute la demande.

| Champ | Ce qu'il contient | Limite |
| --- | --- | --- |
| `request` | la demande, **telle que la personne l'écrit** | 1 000 caractères |
| `history` | les demandes d'avant, et les réponses du modèle, où « … » remplace chaque chiffre pris dans la page | 6 échanges, 600 caractères par réponse |
| `context.can` | les noms des actions que l'éditeur sait faire | 40 |
| `context.page` | format, gabarit, densité, habillage, sujet et période ; le territoire sous une clé courte (`e1`), jamais son code | |
| `context.selection` | les identifiants des blocs choisis | 50 |
| `context.blocks` | pour chaque bloc : identifiant, type, rôle, emplacement, forme, indicateur, regroupement, comparaison, période, et combien de caractères y tiennent | 60 blocs |
| `context.offer` | le catalogue : noms des sujets, des dimensions, des gabarits et des habillages offerts à tous ; nom et définition des indicateurs ; formes de graphiques | 40 indicateurs, 200 caractères par définition |
| `context.offer.entities` | les noms des territoires **que la demande cite**, trouvés par le navigateur ; celui de la page, sous le nom « Entité de la page » si la demande ne le cite pas | 20 |
| `context.facts` | ce dont parle un constat (« évolution des réparations ») et les noms de ses trous, **jamais ses valeurs** | 24 |
| `context.layers` | seulement s'il y a une carte : pour chaque couche, une clé courte, son nom, sa géométrie, le nom technique, le nom et le genre de ses champs, son style, les noms des styles de la bibliothèque, et ce que l'éditeur sait en faire | 10 couches |
| `context.layers.values` | les noms des valeurs d'un filtre **que la demande cite** ; l'éditeur n'en envoie encore aucune | |
| `step`, `repair` | le numéro du tour ; après un refus, la réponse refusée du modèle, sans adresse ni jeton, et la liste des fautes | 3 tours, une réparation |

Tout le contexte tient dans 64 000 caractères. Le service y ajoute la consigne, qui est la même pour tous, les phrases permises avec leurs trous, le schéma de la réponse, le nom du modèle et ses réglages. L'en-tête ne porte que la clé du fournisseur.

- **Ce qui ne part pas** :
  - aucune valeur : ni chiffre d'un bloc, ni ligne d'une couche, ni cellule d'un tableau, ni seuil d'un style ;
  - aucun texte écrit dans la page : ni titre, ni paragraphe, ni note, ni description, seulement leur place ;
  - ni jeton, ni nom de la personne, ni adresse d'une couche, ni identifiant de l'infographie : aucun champ n'existe pour eux ;
  - ni une couche dont les chiffres sont protégés ([ADR-53](0053-disclosure-threshold.md), [ADR-76](0076-one-grouping-per-page.md)), ni un champ que l'administration a fermé ;
  - ni le nom d'un habillage personnel, dont seule la référence part.
- **Pourquoi les valeurs restent** :
  - Un modèle qui n'a pas les chiffres ne peut ni les recopier de travers, ni les faire sortir. Il écrit un trou, `{f1.change}`, et l'application met la valeur de la page. Un chiffre qu'il écrit lui-même fait refuser sa réponse.
  - Une valeur protégée par un seuil serait sortie du Portal, sans moyen de la reprendre.
  - Les valeurs ne servent pas à choisir une forme ou un regroupement : le modèle en connaît le genre, le nom et la définition.
- **Ce que la règle ne couvre pas** :
  - Une personne peut écrire un nom ou un chiffre confidentiel dans sa demande : il part. Seuls une adresse, un jeton et un mot de passe sont reconnus, d'après leur forme.
  - Les textes du catalogue et les noms des couches et des champs partent tels que l'administration ou l'auteur de la couche les a écrits. Ne rien y mettre de confidentiel.
  - Les identifiants des blocs et des indicateurs, et les noms techniques des champs, partent aussi.
  - Ce que le fournisseur garde dépend de l'accord signé avec lui, et non de l'application.
- **Conséquences** :
  - Ajouter un champ au contexte change cette table, et demande une nouvelle lecture par la personne qui a signé l'accord.
  - Une réponse du modèle n'est jamais qu'une proposition : l'éditeur ne connaît que la liste fermée de ses actions, et rien ne change sans un clic sur « Appliquer ». Il n'existe d'action ni pour enregistrer, ni pour partager, ni pour exporter, ni pour lire une adresse.
  - Le service garde, 90 jours, qui a appelé, quand, quel modèle, l'issue et la durée. Il ne garde ni la demande, ni la réponse, dans la base comme dans le journal.
  - L'assistant ne peut pas commenter une valeur : il choisit la phrase, l'application la remplit.
- **Écartées** : envoyer les valeurs arrondies, qui sortent quand même ; envoyer les textes de la page, qui peuvent nommer des personnes et donner des ordres au modèle ; laisser le service lire les données lui-même, ce qui lui demanderait un jeton ([ADR-39](0039-tokenless-gateway.md)).
