# Phase 4 : questions et choix par défaut

Le travail avance avec le choix provisoire. Un changement après coup coûte ce que dit la dernière colonne. Aucun de ces choix n'a été validé par une personne.

## 1. À trancher en premier

| N° | Question | Choix provisoire | Pourquoi | Coût d'un changement |
| --- | --- | --- | --- | --- |
| Q1 | La file des travaux : pg-boss, nommé dans les conséquences d'ADR-29, ou une table ? | Une table `jobs` (4.6a) | pg-boss n'est installé nulle part. Il faut de toute façon une ligne par travail pour l'état, l'annulation et le jeton. Une centaine de lignes, aucune dépendance | Moyen : remplacer `worker.ts`, garder table et écrans. ADR-29 est à compléter dans les deux cas |
| Q2 | Un lecteur sans accès à une couche : comment le savoir pour les fichiers figés ? | Le service lit la description de chaque couche avec le jeton du lecteur, à la demande, sans rien garder (4.2d). Au doute, refus | Seul contrôle possible côté service. C'est un usage nouveau du jeton d'une personne par le service, en marge d'ADR-02 | Faible si l'on ferme les fichiers à tous sauf l'auteur ; élevé si l'on veut un contrôle ligne à ligne |
| Q3 | Une vue filtrée peut être lisible par le lecteur et lui cacher des lignes. L'édition figée lui montrerait alors un total qu'il ne peut pas recalculer | Admis et documenté | Non détectable par la description de la couche | Faible : réserver les éditions à l'auteur et aux éditeurs |
| Q4 | Éditions figées : ADR-51 demande PDF/A-2u, dont le profil est prévu en phase 5 | Garder en phase 4 le document calculé et un PDF accessible ; produire l'archive en phase 5 depuis ce document | Rien n'est recalculé, donc l'archive montrera les mêmes chiffres | Nul si la phase 5 suit. Sinon, avancer 5.3 avant le pilote |
| Q5 | Où garder les fichiers (exports 90 jours, éditions sans limite) ? | Dans PostgreSQL, 2 Go par personne | Aucun volume de plus ; une seule sauvegarde | Moyen : un volume, une migration, une seconde sauvegarde. À décider avant que la base dépasse une dizaine de Go |
| Q6 | Seuil de masquage relevé : les infographies existantes ? | Le plus élevé des deux seuils s'applique à la lecture, partout, sans attendre l'auteur (4.11). Un seuil abaissé attend une mise à jour | Le secret passe avant la stabilité d'une version | Faible |
| Q7 | Éditions et fichiers produits **avant** le relèvement | Rien n'est effacé ; l'administrateur voit combien d'éditions existent | Une édition est immuable, et un fichier remis ne se rattrape pas | Faible : fermer ces éditions aux lecteurs |
| Q8 | Ce que la page de rendu reçoit pour un travail long (ADR-68 : « ni jeton ni ligne de données ») | La définition et les agrégats déjà masqués | Même code que l'éditeur, un seul moteur de page. Ce sont les valeurs que la page affiche | Élevé : composer les textes et les dessins dans le service |
| Q9 | Durée du journal d'audit (qui, quoi, quand) | 12 mois, lecture par l'administrateur | Donnée personnelle : il faut une durée | Nul : une constante. **À confirmer avec la personne chargée de la protection des données** |

## 2. Choix de fonction

| N° | Question | Choix provisoire | Pourquoi | Coût d'un changement |
| --- | --- | --- | --- | --- |
| Q10 | Un groupe peut-il **modifier**, ou seulement consulter ? | Les deux, au choix pour chaque groupe | Le profil « lecteur » suppose un droit d'édition distinct | Faible |
| Q11 | Avec quels groupes partager ? | Ceux dont l'auteur est membre | Le service peut le vérifier | Faible |
| Q12 | L'administrateur voit-il toutes les infographies ? | Non : il transfère sans lire | Ses droits portent sur les réglages | Faible |
| Q13 | Avertir des groupes sans accès : jusqu'où ? | Partage de l'élément de chaque couche, sinon « accès non vérifié » | Le Portal ne dit pas simplement ce que lit chaque membre | Moyen |
| Q14 | Vignettes dans la bibliothèque | Aucune, sauf séries et éditions | Une vignette montre des chiffres ; un lecteur n'a pas toujours accès à la source | Moyen : vignette schématique, sans valeur |
| Q15 | Statistique libre : quel seuil ? | Le plus élevé des seuils publiés sur la couche, sinon du catalogue, sinon 5 ; jamais moins | L'auteur ne doit pas contourner le catalogue | Nul : un réglage |
| Q16 | Minimum et maximum sous un seuil | Montrés si le groupe atteint le seuil | Ils sont pourtant la valeur d'une seule entité | Faible : les refuser dès qu'un seuil existe. **Avis de la personne qui tient le catalogue souhaité** |
| Q17 | Filtre venu d'Experience Builder repris en partie ? | Non : repris en entier ou écarté, et dit | Un filtre partiel donne un chiffre faux sans signe | Faible |
| Q18 | Carte pivotée | Refusée | L'impression rend un rectangle droit ; l'échelle graphique serait fausse | Élevé |
| Q19 | Redimensionner ou pivoter plusieurs blocs ensemble | Non ; déplacer, aligner, répartir, supprimer oui | Rare, et les textes changeraient de corps | Moyen |
| Q20 | Aimant sur un bloc pivoté | Sur sa boîte droite, pas sur son côté incliné | `snap` ne connaît que des rectangles droits | Moyen |
| Q21 | Rotation au clavier : aucun raccourci n'était prévu | Alt+Maj+flèches (1°), avec Ctrl 15°, et un champ | ADR-35 demande un équivalent pour chaque geste | Nul |
| Q22 | Actualisation : calculer dès la connexion ? | Compteur à la connexion, calcul à l'ouverture de l'écran | Pas de requêtes que personne n'a demandées. **S'écarte du « brouillon prêt en arrière-plan »** | Faible : lancer le premier calcul après le premier affichage |
| Q23 | Données saisies dans un modèle | Colonnes gardées, lignes vidées | Un modèle ne garde aucune donnée | Faible |
| Q24 | Une infographie avec édition, à la corbeille depuis 30 jours | Gardée, jusqu'à une suppression définitive explicite | Les éditions sont sans limite de temps | Faible |
| Q25 | Série : 20 entités en moins de 3 minutes | Pages composées d'abord, fichiers ensuite | Contrôler avant d'exporter ; 20 fichiers consommeraient l'essentiel du quota de 30 exports | Moyen |
| Q26 | Widget : version | Écrit pour Experience Builder 1.17 | Demandé ainsi. Un Portal 11.5 a sa propre version intégrée, qui peut différer | Faible : refaire l'essai, changer `exbVersion` |

## 3. Contradictions relevées

1. **ADR-29 et la pile technique** nomment pg-boss, absent du dépôt (Q1).
2. **ADR-51 et l'ordre des phases** : édition en PDF/A-2u, profil en phase 5 (Q4).
3. **Exports multipages délégués** dans 4.6, alors que la définition n'a qu'une page jusqu'à 5.1. Le plan fait A3 et séries ; 5.1 et 5.2 ajouteront leur sorte de travail.
4. **ADR-60 et ADR-70** : « jamais révoqué » reste en vigueur, et la clôture de 4.6 dépend d'un essai de révocation. Le code est donc fusionné sans révocation ; 4.7 n'attend pas.
5. **ADR-02 (« aucune régénération planifiée »)** et la purge automatique : la purge ne touche que les données de MapStudio.
6. **« Une mise à jour n'altère pas une infographie existante »** et le seuil relevé (Q6).
7. **Vignettes dans la bibliothèque** attendues à l'ouverture, sans tâche dans aucune phase (Q14).

## 4. Points sans tâche dans aucune phase

- Jeton expiré pendant l'édition : la reconnexion se fait par redirection, avec reprise du brouillon, et non dans une fenêtre. Aucun travail n'est perdu ; l'écran change. Défaut : laisser ainsi.
- Drapeaux de fonctionnalité : seul `JOBS_KEY` en tient lieu. Tests de fumée après déploiement et erreurs du navigateur remontées au service : à rattacher à 5.5.
- Réglage par l'administrateur du service d'impression : à vérifier en fin de phase 3 ; sinon à rattacher à 5.5.

## 5. Ce que seule une personne peut faire

**Avant ou pendant la phase**

- [ ] Répondre à Q1, Q2, Q4, Q6 et Q9
- [ ] Enregistrer la **seconde adresse de retour** de l'application dans le Portal : `https://<adresse de MapStudio>/api/jobs/return`
- [ ] Créer `JOBS_KEY`, la garder hors de la base et de ses sauvegardes
- [ ] Régler le proxy : ne pas garder la chaîne de requête des deux adresses de retour
- [ ] Lire la durée maximale des jetons de l'organisation : sous 120 minutes, aucun travail long n'est possible

**Essai sur un Portal réel (condition de clôture de 4.6)**

- [ ] Révoquer le jeton d'un travail : la session du navigateur vit-elle encore ?
- [ ] Se déconnecter pendant un travail : le travail finit-il ?
- [ ] Deux autorisations de la même personne en même temps : admises ? mot de passe redemandé ?
- [ ] 130 minutes demandées : accordées, sans repartir à chaque renouvellement ?
- [ ] Une couche d'un serveur fédéré accepte-t-elle le jeton du travail tel quel ?
- [ ] Une carte d'un travail long s'imprime, conforme à l'écran, étiquettes comprises
- [ ] Ce que gardent les journaux du Portal, du serveur et du proxy : aucun jeton, aucun code

**Avant le pilote**

- [ ] Installer le widget dans Experience Builder ; vérifier la version intégrée au Portal ; essayer couche, entité et filtre
- [ ] Restaurer une vraie sauvegarde ; mesurer sa taille et sa durée avec des fichiers
- [ ] Vérifier avec deux comptes réels qu'un lecteur sans accès ne voit ni valeur ni fichier
- [ ] Choisir 5 à 10 auteurs, 4 à 6 semaines, une personne qui recueille les retours
- [ ] Informer les auteurs du journal d'audit et de sa durée
- [ ] Parcourir au clavier et au lecteur d'écran : partage, série, placement libre

**À la fin du pilote**

- [ ] Remplir `docs/pilot.md` ; dire si le critère de sortie est atteint. **Aucun agent ne le déclare**

## 6. Risques

| Risque | Signe | Réponse prévue |
| --- | --- | --- |
| Le Portal n'accorde pas 2 h | `too-short` à chaque lancement | Export direct seul ; séries plus courtes à étudier |
| La base grossit | taille du volume, durée de sauvegarde | Q5 : volume séparé |
| Une condition d'accès oubliée | infographie visible d'une autre personne | Une seule porte, matrice de droits, relecture de sécurité |
| `Canvas.tsx` est modifié par trois tâches | conflits, régressions de gestes | Une à la fois, tests de geste inchangés |
| Poids de l'éditeur proche de 350 Ko | CI rouge | Tout à la demande ; sortir du code avant d'en ajouter |
| Calcul long dans le processus du service | requêtes lentes pendant une série | Plafond de 20 000 lignes, puis `worker_threads` |
| Phases 2 et 3 non closes | signatures « à vérifier » fausses | Relire dans `main` avant chaque tâche des vagues C à F |

## 7. À faire hors de ce plan

- Compléter ADR-29 (Q1), ADR-51 (Q4), ADR-68 (Q8) et ADR-02 (Q2) selon les réponses.
- Phase 5 : archive des éditions, sortes de travail pour plusieurs pages et atlas, quotas réglables.
