# Phase 2 : questions, risques et points non couverts

Chaque question a un choix provisoire, déjà appliqué dans le [plan](2026-12-24-phase-2.md). Le travail peut donc avancer sans réponse. La colonne « Coût d'un changement » dit ce qu'une autre réponse obligerait à refaire.

## 1. À trancher en premier

| N° | Question | Choix provisoire | Pourquoi | Coût d'un changement |
| --- | --- | --- | --- | --- |
| 1 | **Qui peut modifier le catalogue et les habillages ?** L'exigence nomme une personne chargée des données et une autre chargée des réglages, sans dire comment le service les reconnaît. | Deux groupes du portail, désignés par deux réglages du déploiement. Réglage vide : personne. | Le portail gère déjà les personnes ; la réponse d'identité devrait contenir les groupes (à vérifier par 2.2a). | Faible : une fonction du service. Mais **sans ces deux groupes créés, l'écran de gestion est vide**. |
| 2 | **Comment montrer une carte avant la phase 3 ?** Quatre gabarits attendent une carte, et les cartes ArcGIS arrivent en phase 3. | Carte schématique, dessinée depuis la couche de référence. Sans contours : barres triées. | Le gabarit reste complet et vectoriel. La phase 3 remplacera la carte dans une version 2 des gabarits. | Moyen : les gabarits concernés passent en version 2. Le critère « 4 sur 5 publiables » sera jugé **sans vraie carte**. |
| 3 | **Jusqu'où va le masquage entre blocs ?** | Tout bloc de la page compte ; seuil le plus strict de la page ; taux proche de 100 % masqué aussi ; une équation suivie à la fois. | Un taux à côté de son dénominateur donne le numérateur : l'oublier rendrait le seuil inutile. | Moyen. Plus strict : plus de blocs hachurés. Plus souple : à assumer par écrit par la personne chargée des données. |
| 4 | **Une charte modifiée change-t-elle les infographies existantes ?** Deux exigences se contredisent : la charte a « une version unique active », et une mise à jour n'altère pas une infographie existante. | Elle ne change rien d'existant. Un avis propose la nouvelle version. | Une page déjà validée ne doit pas changer seule. | Faible avant 2.12b, moyen après. |
| 5 | **Que garde un texte « À retenir » une fois retouché ?** L'exigence permet qu'un texte désigne des faits ; elle dit aussi qu'une retouche le fige. | Retouché, il devient un texte ordinaire : ses chiffres ne suivent plus les données. Un clic rend l'automatique, sans la retouche. | Mélanger prose libre et chiffres vivants peut donner une phrase fausse. | Élevé : des trous vivants dans un texte demandent un champ dans la définition et dans l'éditeur de texte. À dire **avant 2.0**. |

## 2. Contradictions et trous

| N° | Constat | Choix provisoire | Pourquoi |
| --- | --- | --- | --- |
| 6 | Les gabarits sont rangés en base à un endroit, dans le dépôt à un autre. | Dans le dépôt. | La décision la plus récente le dit, et les captures les valident. |
| 7 | Les zonages sont « déclarés par la personne chargée des données » et « par configuration de déploiement, hors dépôt ». | Fichier de déploiement ; pas d'onglet. | Deux adresses de couches et quelques champs, qui changent rarement. |
| 8 | Le gabarit Dossier fait 2 à 4 pages ; le multipage arrive en phase 5. | Une page. | L'exigence l'admet. |
| 9 | « Neuf rendus par format » : 576 images à comparer à chaque fusion. | 136 captures à chaque fusion, 576 rendus contrôlés sans comparaison la nuit. | Temps de CI et poids du dépôt. |
| 10 | Un dégradé devient une image dans le PDF imprimeur, alors que tout doit rester vectoriel. | 48 bandes unies. | Seul moyen simple ; à regarder imprimé. |
| 11 | Une boîte à moustaches classique montre le minimum et le maximum, donc une ligne précise. | 5ᵉ et 95ᵉ centiles, avec mention. | Secret statistique. |
| 12 | « Mots de sens selon l'indicateur » : hausse et baisse, ou amélioration et dégradation ? | Hausse et baisse. La couleur dit le sens. | Un jugement écrit appartient à l'auteur. |
| 13 | « Année en cours au choix de l'auteur, bloc par bloc ». | Le choix est la période du bloc ; la comparaison s'arrête au même jour, avec la mention « données provisoires ». Comparer une année en cours à une année entière n'est pas offert. | La comparaison serait fausse. |
| 14 | Une définition peut porter plusieurs comparaisons ; la phase 1 n'en a qu'une par bloc. | Une seule, plus une référence. | Aucun dessin prévu n'en montre deux. |
| 15 | L'âge des données « par rapport à la source » : l'éditeur relit déjà l'empreinte. | Relue juste avant l'export. | Une page restée ouverte peut dater. |
| 16 | L'A3 paysage existe dans le code mais n'est pas demandé. | Gardé, couvert par les gabarits. | Le retirer casserait des infographies de la phase 1. |
| 17 | « Couleur libre avec une variable de déploiement » relève du mode avancé (phase 4). | Seules les couleurs de l'habillage sont proposées. | Rien au-delà de la phase. |
| 18 | Formulaires de l'administration générés depuis les schémas ; le mode avancé en demande aussi, en phase 4. | Un générateur minimal, pour les types utilisés seulement. | La phase 4 l'étendra si besoin. |
| 19 | Un mode simple qui montre « les types recommandés » et un mode avancé qui montre tout. | Trois formes conseillées, puis « Toutes les formes ». | Il n'y a pas encore de mode avancé. |
| 20 | Le thème partagé du portail est plus simple à lire que celui d'une application, et donne un logo. L'ADR-07 laisse la question ouverte. | Non lu. | À trancher avant 2.12b. Ajout estimé : 150 lignes. |
| 21 | Valeurs des thèmes standard d'Esri : droit de copie non établi. | Lues à l'import, jamais livrées ; à défaut, couleurs de la charte. | Règle de l'ADR-07. |
| 22 | Licence de réutilisation des données : réglage du déploiement ou choix de l'auteur ? | Les deux : liste et défaut au déploiement, choix par infographie. | |
| 23 | La projection des cartes schématiques est nommée dans l'exigence ; le dépôt doit rester neutre. | Réglage du déploiement ; à défaut, projection de la couche. | |
| 24 | Un tableau saisi peut-il nourrir « À retenir » ? | Non. | Ni additivité, ni sens, ni période connus. |
| 25 | Les jetons doivent être « partagés par l'interface ». Aujourd'hui l'interface et la page ont deux jeux séparés. | Ils le restent. | Une charte vive ne doit pas rendre l'éditeur illisible. |
| 26 | Quota d'images : aucun chiffre donné. | 200 images et 200 Mo par personne, 8 Mo par image. | Volume attendu faible. |
| 27 | Facteurs de la note d'un fait : non chiffrés. | 0,5 ampleur, 0,3 fiabilité, 0,2 angle. | À régler sur de vraies données, dans un seul fichier. |

## 3. Ce que seule une personne peut faire

**Avant la phase, ou pendant sa première moitié**
- [ ] Fournir la charte, les logos et le statut des polices. Sans eux, les habillages restent neutres et la validation est à refaire.
- [ ] Désigner les deux groupes du portail (question 1).
- [ ] Fournir les couches de référence des zonages, avec contours, code, nom et dénominateurs, et la couche large si une comparaison large est voulue.
- [ ] Choisir deux ou trois sujets, 6 à 15 indicateurs chacun, et leurs seuils. Ces données restent hors du dépôt.
- [ ] Donner la projection et la liste des licences.

**Pendant et à la fin**
- [ ] **Critère de sortie : 4 infographies sur 5 publiables après 5 minutes de retouche**, jugées par la personne chargée de la communication, sur de vraies données. Aucun agent ne le déclare atteint.
- [ ] Valider les huit gabarits et les trois habillages sur planche.
- [ ] Relire toutes les phrases types en français (relevé de 2.5a) et la liste des pictogrammes.
- [ ] Comparer 10 indicateurs réels à un calcul de référence indépendant.
- [ ] Relire les règles de masquage avec la personne chargée des données, et essayer de retrouver une valeur cachée.
- [ ] Mesurer les délais des variantes sur le poste type et le réseau réel.
- [ ] Importer le thème d'une vraie application avec un compte Viewer.
- [ ] Imprimer une page avec dégradé, motif et photo.
- [ ] Faire essayer le parcours par des non-spécialistes : publiable en moins de 10 minutes pour 4 sur 5.

## 4. Risques

| Risque | Effet | Parade dans le plan |
| --- | --- | --- |
| Poids de l'éditeur : 21 Ko de marge, 18,5 déjà attribués | CI rouge en fin de phase, sur la dernière tâche | Budget par tâche ; mesure refaite par 2.0 ; le panneau de bloc sort en premier |
| File unique des tâches de l'éditeur (une dizaine) | Les voies pures finissent bien avant | Pures d'abord ; aucune septième voie n'aiderait |
| 2.0 trop grosse (1 450 lignes) et en tête | Tout attend | Elle ne dessine rien ; cinq tâches partent sans elle |
| Champ oublié dans la version 2 de la définition | Seconde migration, et conflit entre voies | Champs tirés de toutes les sections ; une tâche bloquée s'arrête et le signale |
| Modifications en attente dans un brouillon ancien | Travail perdu à la mise à jour | Conversion et test dédiés dans 2.0 |
| Première variante en 2 s : une requête réelle peut prendre 1,5 s | Critère manqué | Préchargement avant le choix du format ; chiffres d'abord ; à mesurer sur le vrai portail |
| Masquage entre blocs : combinaison de plusieurs équations non suivie | Valeur retrouvable par un lecteur averti | Limite écrite, contrôle indépendant, relecture humaine |
| Mémoire du service : 279 Mo mesurés sur 300, avant les images | Export refusé ou service arrêté | 12 Mo d'images par document ; mesure bloquante dans 2.13b |
| Contours simplifiés par le serveur, polygone par polygone | Fentes entre zones voisines | Tolérance sous 0,1 mm ; à voir sur les vraies couches |
| Pages belles sur données synthétiques, ternes sur les vraies | Critère de sortie manqué | Essayer un vrai sujet dès la fusion de 2.8b, sans attendre 2.10b |
| Noms de champs et formes de réponse du thème, vus en ligne et non sur la version cible | Import partiel | Repli par couleur, notes à l'auteur |
| Demandes 31 à 37 modifiées avant fusion | Signatures du plan fausses | Relecture prévue avant de lancer 2.0 |

## 5. Relecture exigence par exigence : ce qui n'est pas couvert

**Non prévu en phase 2, à placer**
- Mesures minimum, maximum et écart type d'un indicateur : absentes de la phase 1 et de ce plan. Proposition : avec les statistiques libres du mode avancé. Le minimum et le maximum demandent une règle de masquage.
- Veuves et orphelines dans les paragraphes : la phase 1 règle les espaces et la césure, pas la dernière ligne d'un seul mot. À ajouter au moteur de texte.
- Simulation en niveaux de gris pour l'habillage Sobre : avec l'aperçu d'impression, phase 3.
- Quinze scénarios chronométrés sur un exécuteur dédié : seuls ceux de la création et des panneaux nouveaux sont ajoutés ici, à titre indicatif.
- Un graphique retouché à la main qui se fige, comme un texte : le plan ne fige que les textes. Un graphique garde ses réglages et suit les données.
- Mise à jour d'une référence de gabarit vers sa version suivante : l'avis existe pour les indicateurs et les habillages, pas pour les gabarits. Inutile tant qu'il n'y a qu'une version.
- Glisser un bloc ou un gabarit depuis un panneau gauche, calques : le menu « Ajouter » en tient lieu.
- Données par tranches pour l'histogramme d'un champ continu : la phase 1 classe des groupes ; aucune demande ne découpe un champ en tranches. Même limite pour la pyramide, qui attend une dimension déjà en tranches.
- Avis « style non imprimable » et « couche rendue en image » : phase 3.

**Prévu dans une autre phase, vérifié**
- Cartes ArcGIS, légendes, styles, onglet des politiques de style, aperçu d'impression : phase 3.
- Mode avancé, palette de commandes, placement libre complet, pinceau de style, bibliothèque et partage, actualisation, modèles de document, travaux longs, numéro d'édition : phase 4.
- Multipage, archive, quotas réglables, visite guidée : phase 5.
- Treemap, essaim, Sankey, assistant : second lot.

**Couvert, mais seulement en partie**
- Palettes et tableaux : le tableau dessiné n'est pas un vrai tableau dans le PDF accessible ; il a un texte alternatif.
- « Au moins un module entre deux blocs » : garanti sur la grille, simple avis en placement libre.
- Contraste d'un texte posé sur une photo : signalé « à vérifier », non calculé.
- Images servies à d'autres que leur propriétaire : attend le partage de la phase 4.

## 6. À faire hors de ce plan

- Un fichier `tsconfig.tsbuildinfo` est versionné par erreur dans les branches des tâches 1.12 (panneaux) et 1.13 (jonction). À retirer avant leur fusion.
