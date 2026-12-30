# Phase 5 : questions, risques et points non couverts

Chaque question a un choix provisoire, déjà appliqué dans le [plan](2026-12-24-phase-5.md). Le travail peut donc avancer sans réponse. La dernière colonne dit la conséquence du choix, ou ce qu'une autre réponse obligerait à refaire.

## 1. À trancher en premier

| N° | Question | Choix provisoire | Pourquoi | Conséquence, coût d'un changement |
| --- | --- | --- | --- | --- |
| 1 | **Qui fait l'audit d'accessibilité, et quand ?** Il conditionne l'ouverture, et personne ne l'a commandé. | Commande à passer dès la phase 4, audit sur une version figée après 5.1e et 5.2f. | C'est le délai le plus long de la phase, et aucun agent ne peut le raccourcir. | Chaque semaine de retard repousse l'ouverture d'autant. |
| 2 | **Les sauvegardes sortent-elles de la machine ?** Le script écrit dans un dossier de la machine. | Dossier local, copie ailleurs laissée au système de sauvegarde existant. | Le script ne peut pas connaître la destination. | **Sans copie, une panne de disque emporte tout.** Changement : une commande après le script. |
| 3 | **Masquer davantage dans un atlas ?** Pages côte à côte, une valeur masquée se retrouve par soustraction. | Une seconde entité est masquée quand une seule l'est, sur toutes les pages et dans la synthèse. | Le secret doit tenir sur tout le document. | Quelques cases « secret » sans raison visible ; l'écran l'explique. Y renoncer : facile, mais c'est une décision de la personne chargée des données. |
| 4 | **Un seul fichier « accessible et d'archive » ?** Le fichier accessible est déjà PDF/A-2u. | Oui. L'archive lui ajoute sources et date des données. | Deux fichiers presque identiques seraient à maintenir et à expliquer. | Faible : un second nom dans la fenêtre d'export. |
| 5 | **Un document de 2 à 4 pages passe-t-il par un travail délégué ?** La décision sur les travaux longs cite les « exports multipages ». | Non en A4 : export ordinaire. Oui en A3, ou si le délai est dépassé. | Quatre pages A4 tiennent dans 60 s ; demander une autorisation de 2 h pour cela serait lourd. | Faible : la route est choisie en un endroit. |

## 2. Contradictions

| N° | Constat | Choix provisoire | Conséquence |
| --- | --- | --- | --- |
| 6 | Archive rangée au lot 1, planifiée en phase 5, alors que les éditions figées, qui l'exigent, arrivent en phase 4 (4.2). | 5.3a part aujourd'hui, pour être prête avant 4.2. | Sinon, les premières éditions figées n'auraient ni sources ni date dans le fichier, et ne se refont pas. |
| 7 | Une édition figée doit être **vérifiée** avant d'être enregistrée, mais le vérificateur (veraPDF, en Java) n'existe qu'en CI. | En service : les contrôles du code, qui refuse plutôt que d'émettre un fichier douteux. En CI : veraPDF. | Un défaut inconnu des deux passerait. Autre voie : un quatrième conteneur Java, contraire aux trois conteneurs décidés. |
| 8 | Stockage : 2 Go par personne demandés, 200 images et 200 Mo dans le code. | 2 048 Mo réglables ; le nombre d'images reste à 200 tant que personne ne le dépasse. | À 20 personnes, jusqu'à 40 Go dans la base **et dans chaque sauvegarde** : 42 fichiers. Commencer à 200 Mo serait plus prudent : une valeur à changer. |
| 9 | Mesures « anonymes », mais la route demande une session. | Session exigée, nom jamais écrit. | Les erreurs d'avant la connexion ne sont pas comptées. |
| 10 | Une planche de vignettes « avant l'export », mais tout se passe sur le serveur. | Planche composée dans le navigateur, sans lancer de travail. | Les cartes y sont des images d'éditeur, pas des impressions. |
| 11 | Sommaire **et** index : classés par nom, ils sont identiques. | Les deux existent ; l'index est décoché quand l'ordre est le nom. | Aucune. |
| 12 | « Fichiers d'export gardés 90 jours », mais un export ordinaire ne garde aujourd'hui qu'une trace et une empreinte. | Seuls les résultats de travaux longs et les éditions figées sont gardés. | Garder tous les exports : à demander à la phase 4. Poids de la base et des sauvegardes à recalculer. |
| 13 | « Tests de fumée après chaque déploiement », mais ceux qui existent arrêtent des conteneurs. | Un second script, en lecture seule. | Aucune. |
| 14 | L'exigence de supervision comprend la disponibilité : un service arrêté ne peut pas dire qu'il l'est. | `/health` pour une sonde extérieure. | Outil à choisir, tâche humaine. |

## 3. Points non précisés

| N° | Question | Choix provisoire | Coût d'un changement |
| --- | --- | --- | --- |
| 15 | PNG et SVG d'un document de plusieurs pages | La page affichée seulement | Faible : un ZIP de toutes, avec `zipOf` déplacé |
| 16 | L'atlas compte-t-il comme un travail long du jour ? | Oui, 3 par jour, séries comprises | Une valeur |
| 17 | Une entité en panne au milieu d'un atlas | Deux reprises, puis arrêt en la nommant. Jamais de page manquante sans le dire | Faible |
| 18 | Atlas trop lourd pour un seul fichier | Parties numérotées, dans le même volume | Faible |
| 19 | Atlas d'un document de plusieurs pages | Non : la page affichée seule | Moyen : le plan compte alors plusieurs pages par entité |
| 20 | Nombre d'entités d'un atlas | 1 200, soit au moins 4 volumes ; la limite réelle est 2 h de travail | Une valeur |
| 21 | Réglage pour refuser les mesures anonymes | Aucun | Faible. Avis de la personne chargée de la protection des données à recueillir |
| 22 | Durée de garde des compteurs | 400 jours, pour comparer d'une année à l'autre | Une valeur |
| 23 | Visite guidée : lancée ou proposée ? | Proposée, une fois par poste | Faible |
| 24 | Contenu des exemples | Atelier de réparation imaginaire, données saisies | Des exemples propres au service se partagent comme des modèles, sans code |
| 25 | Page « À propos » visible sans connexion | Oui | Une ligne |
| 26 | Quatrième page du Dossier | Vide, ajoutée à la main | Faible |

## 4. Ce que seule une personne peut faire

**Avant la phase**

- [ ] Commander l'audit d'accessibilité et réserver une contre-visite.
- [ ] Choisir où vont les sauvegardes hors de la machine, qui y a accès, et combien de temps.
- [ ] Demander l'avis de la personne chargée de la protection des données : mesures, journaux, sauvegardes, durées.
- [ ] Demander la validation de sécurité : jeton délégué d'un atlas, contenu des sauvegardes.

**Pendant**

- [ ] Programmer `deploy/backup.sh` sur la machine, et être prévenu quand il échoue.
- [ ] Garder à part, hors de la base et des sauvegardes, la clé des jetons délégués et les fichiers de configuration.
- [ ] Choisir l'outil qui surveille `/health` de l'extérieur.
- [ ] Lancer un atlas de 100 pages sur le vrai portail : durée, effet sur le serveur d'impression partagé, révocation du jeton.
- [ ] Lire un document de trois pages et un atlas avec un lecteur d'écran.
- [ ] Faire accepter un document de plusieurs pages par un imprimeur.
- [ ] Juger la qualité visuelle du Dossier dans les trois habillages.
- [ ] Fournir contact, responsable et texte de la page « À propos ».
- [ ] Faire essayer la visite et le guide par des personnes qui ne connaissent pas l'application.

**À la fin**

- [ ] **Restaurer une vraie sauvegarde sur la vraie machine**, avec `check`, puis une fois avec `replace` avant l'ouverture. Noter la durée. Recommencer chaque trimestre.
- [ ] Revenir une fois à l'image précédente, montre en main : moins de 5 minutes.
- [ ] Publier la déclaration d'accessibilité, avec les constats restants.
- [ ] Regarder, après un mois, les trois mesures les plus lentes ; puis chaque mois.
- [ ] **Décider de l'ouverture générale.**

## 5. Risques

| N° | Risque | Signe | Parade |
| --- | --- | --- | --- |
| R1 | L'arbre des balises ne survit pas à la réunion | veraPDF rouge à la première étape de 5.3c | Parties séparées ; l'atlas n'est pas bloqué |
| R2 | 100 pages dépassent 15 min | Deux cartes par page, ou impression au-delà de 15 s | Durée dite avant ; sélection plus petite |
| R3 | L'atlas ralentit le serveur d'impression partagé | Impressions des autres personnes plus longues | 4 au total, tenues par le service ; l'export dans le navigateur n'est pas compté dans ce total |
| R4 | La mémoire du moteur déborde quand un atlas et deux exports se croisent | Conteneur redémarré | Une place au plus pour l'atlas ; mesuré la nuit |
| R5 | Le secret par entité masque trop | Beaucoup de cases « secret » dans de petites entités | Période plus longue, zonage plus large |
| R6 | La phase 4 donne d'autres formes que celles attendues | Bloc « ce que la phase 5 attend » faux | Seules 5.2e, 5.2f, 5.5d et 5.5e en dépendent |
| R7 | La CI ralentit | Travaux `pdf` et `browser` au-delà de 10 min | Contrôles longs la nuit ; branches réunies |
| R8 | L'audit demande une reprise profonde | Constats sur la page dessinée ou les PDF | Le prévoir tôt ; 5.4a et 5.4c avant lui |

## 6. Ce qui n'est pas couvert

- Appels au modèle, leur quota et leur supervision : phase 6.
- Corbeille, transfert des contenus, journal d'audit, notifications, partage : phase 4.
- Alerte par courriel : les notifications restent dans l'application.
- Reprise d'un atlas interrompu : il se relance en entier.
- Sauvegarde continue ou réplique de la base : on peut perdre une journée au plus.
- Export vers un logiciel de bureautique : exclu par décision.

## 7. À faire hors du plan

- Relire le bloc « ce que la phase 5 attend de la phase 4 » dès que son plan existe, et lui transmettre trois demandes : éditions figées après 5.3a ; série soumise au même secret entre entités ; table des jetons nommée et exclue des sauvegardes.
- Ajouter un essai de lecteur d'écran à la recette de la phase 4 : trouver tôt coûte moins.
