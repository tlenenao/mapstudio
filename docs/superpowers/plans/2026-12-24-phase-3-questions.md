# Phase 3 : questions, risques et points non couverts

Chaque question a un choix provisoire, déjà appliqué dans le [plan](2026-12-24-phase-3.md). Le travail peut donc avancer sans réponse. La dernière colonne dit la conséquence du choix, ou ce qu'une autre réponse obligerait à refaire.

## 1. À trancher en premier

| N° | Question | Choix provisoire | Pourquoi | Conséquence, coût d'un changement |
| --- | --- | --- | --- | --- |
| 1 | **A-t-on le droit de publier une image qui contient le SDK des cartes ?** Sa licence permet de redistribuer le code « sans modification », sous l'accord-cadre d'Esri. Elle ne dit rien de clair sur la mise en paquet et la minification, les ressources, une image publique. | Non, tant que personne n'a répondu. L'image publiée est sans cartes ; le déployeur construit la sienne sous son propre accord. La CI refuse de publier l'autre. | Une publication ne se reprend pas. | Faible : un réglage de construction et une ADR. **Sans réponse, chaque installation doit construire son image.** À demander par écrit à Esri. |
| 2 | **Une carte peut-elle dessiner la couche d'un indicateur à seuil de diffusion ?** Le SDK lit et dessine les lignes brutes ; le masquage de la phase 2 ne les voit pas. Une carte par points ou un petit effectif par zone peut révéler ce que la page cache. | Refusé, sauf accord écrit dans la politique de la couche (`showsProtected`). | Le secret doit tenir sur toute la page. | Des cartes attendues seront refusées au début : la personne chargée des données devra signer couche par couche. Plus souple : une ligne à changer, un risque à assumer. |
| 3 | **La règle « deux cartes vivantes » tiendra-t-elle ?** Les essais l'ont vue échouer à la recoloration, même avec une seule carte. | Une carte n'est vivante que si l'on travaille dessus. Les blocs changent tout de suite, la carte 150 ms après le dernier geste. 3.3b l'éprouve tôt. | L'interaction reste rapide ; le dessin de la carte passe après. | Si l'essai échoue : une seule carte vivante. Moyen, contenu dans trois fichiers. La mesure sur le poste type reste **humaine**. |
| 4 | **Limite de quatre impressions en même temps, toutes personnes confondues.** Le navigateur appelle le service d'impression directement : personne ne compte le total. | Deux par personne, tenues par le navigateur. Le total est laissé au nombre d'instances du serveur d'impression. | Un relais par notre service ferait passer les jetons par lui. | Un pic peut ralentir le serveur partagé. Autre voie : le service distribue des places, sans voir les cartes (environ 200 lignes). |
| 5 | **Police des étiquettes.** Les fichiers de caractères du CDN d'Esri ne sont pas dans le paquet : aucun droit de les copier n'est établi. Les polices de la charte ne sont pas sur le serveur d'impression. | Noto Sans, licence libre, fichiers produits ici. Le serveur d'essai l'avait. | Même police à l'écran et sur le papier. | **À vérifier sur le serveur 11.5.** S'il ne l'a pas : l'installer, ou étiquettes désactivées. Une police de charte demanderait de l'installer sur le serveur. |

## 2. Contradictions

| N° | Constat | Choix provisoire | Conséquence |
| --- | --- | --- | --- |
| 6 | « Les seuils ne sont jamais calculés par l'utilisateur », mais des curseurs et des « seuils manuels » sont demandés. | Le SDK calcule ; déplacer un curseur passe la méthode à « Manuelle ». | Aucune. |
| 7 | « Seuils **et couleurs** calculés par le SDK », mais les couleurs doivent venir de la charte. | Seuils par le SDK, couleurs par notre code, dans la palette de l'habillage. | Les palettes propres au SDK ne sont pas offertes. |
| 8 | Classes « arrondies proprement » en légende, alors que le dessin garderait des bornes exactes : la légende mentirait près d'une borne. | L'arrondi vaut pour la légende et le dessin. | Quelques entités changent de classe par rapport au calcul brut. |
| 9 | Deux calculs de classes : le SDK ici, notre code pour les cartes schématiques (phase 2, 5 classes, quantiles). | Gardés tous les deux ; même règle d'arrondi à deux chiffres quand c'est possible. | Une carte schématique et une vraie carte de la même donnée peuvent différer. |
| 10 | Le mode avancé arrive en phase 4, mais couches, rendu complet, étiquettes et JSON sont demandés maintenant. | « Réglages avancés », repliés dans le panneau de carte. | La phase 4 les déplacera. Faible. |
| 11 | La définition ne porte qu'une référence de style ; l'exigence veut la spécification et le dessin enregistrés. | Définition version 3, par une seule tâche. | Les brouillons ouverts migrent. |
| 12 | Style non imprimable « refusé ou signalé », et ailleurs « bloquant ». | Non imprimé : bloquant. Imprimé en image : information. | Une WebMap existante peut être refusée ; le message propose de masquer la couche. |
| 13 | Carte de chaleur « imprimée en image » ; la documentation du SDK ne la cite pas parmi les images. | Information « imprimée en image ». | Vérifié la nuit par 3.9b, corrigé si faux. |
| 14 | Fond en niveaux de gris « pour l'impression » : c'est un effet du SDK, donc une image. | Offert, avec l'avis. | Un fond vectoriel gris demande un fond dessiné en gris par l'organisation. |
| 15 | La politique s'applique « avant export », mais le service ne reçoit que la page calculée, sans les styles. | Le service juge la définition enregistrée ; le navigateur fait foi pour le dessin. | Une personne qui modifie son navigateur peut contourner la règle. Ses droits sur les données, eux, ne changent pas. |
| 16 | Trois photographies A3 à 300 dpi demandent plus que le compte actuel, et la mémoire ne doit pas monter. | Compte à part pour les images recopiées, fixé par une mesure. | Si la mesure échoue : deux photographies, et un message clair. |

## 3. Points non précisés

| N° | Question | Choix provisoire | Conséquence |
| --- | --- | --- | --- |
| 17 | La légende : bloc à part ou partie de la carte ? | Partie du bloc de carte, dessous ou à droite. | On ne peut pas la poser ailleurs sur la page. Moyen à changer. |
| 18 | « Échelle 1:25 000 » : celle du sol ou celle, nominale, du SDK ? Elles diffèrent d'environ 30 % à 45° en Mercator Web. | On montre et on saisit celle du sol ; on enregistre la nominale. | ArcGIS affichera un autre nombre pour la même carte. |
| 19 | Normaliser par la surface | Seulement si la couche a un champ de surface. | Le SDK ne sait pas le calculer sur toute la couche. |
| 20 | Nombre de zones d'histogramme, marge d'emprise, seuil de densité des étiquettes | 20 barres, 5 %, 60 étiquettes pour 100 cm² | À régler sur de vraies cartes. |
| 21 | Un compte dont le catalogue ne dit rien est-il un compte ? | On avertit. | Quelques avis inutiles. |
| 22 | Expressions Arcade dans le style, symboles images | Refusés, sauf dans le rendu d'origine. | Un JSON expert existant peut être refusé. |
| 23 | Priorité des étiquettes | Ordre des couches. | Pas de réglage plus fin dans le SDK 2D. |
| 24 | Un style de bibliothèque suit-il ses nouvelles versions ? | Non : copié, la nouvelle version est proposée. | Même règle que les habillages. |
| 25 | Partage d'un style | Aux groupes dont on est membre. | Une personne qui quitte un groupe le voit encore cinq minutes. |
| 26 | Politique durcie sur une infographie existante | La saisie continue, l'export est bloqué. | |
| 27 | Mentions dans un bloc Sources retouché à la main | Ajoutées sur une ligne à part, non modifiable. | |
| 28 | Projection locale | Celle du déploiement ; refusée si le fond est en tuiles d'une autre projection. | La vue la plus fréquente reste celle de la WebMap. |
| 29 | Carte ArcGIS dans la création guidée | Seulement si une WebMap est choisie ; sinon, carte schématique. | Lier une WebMap à un sujet du catalogue demanderait un champ de plus. |
| 30 | Plafond de poids du SDK | Aucun, relevé seulement (ADR-31). | À fixer après la première mesure réelle. |
| 31 | Aperçu d'impression : PNG basse définition ou PDF ? | PNG à 96 dpi du vrai service. | Montre la police et les couches ; pas les teintes d'imprimeur. |
| 32 | Impressions de nuit sur un serveur public | Dix au plus, anonymes. | À couper si son propriétaire le demande. |

## 4. Ce que seule une personne peut faire

**Avant ou pendant la première moitié**
- [ ] Faire répondre Esri par écrit à la question 1.
- [ ] Dire si Noto Sans est installée sur le serveur d'impression, et donner la liste des polices.
- [ ] Donner l'adresse du service d'impression, son nombre d'instances, son mode, et confirmer qu'il **atteint** les couches sécurisées.
- [ ] Choisir deux ou trois WebMaps, une couche par géométrie, le fond clair par défaut. Ces adresses restent hors du dépôt.
- [ ] Écrire les premières politiques de couche ; dire quelles couches protégées peuvent être dessinées.
- [ ] Poser le secret du contrôle de nuit.

**Pendant et à la fin**
- [ ] **Critère de sortie sur le vrai portail 11.5 :** les 8 types de style, aperçu et PDF côte à côte.
- [ ] Mesurer sur le poste type : glissement, INP de recoloration, première carte, avec deux cartes vivantes.
- [ ] Exporter en A4 et A3 avec le vrai service : durée et poids.
- [ ] Faire imprimer une page avec carte transparente, fond image et étiquettes.
- [ ] Juger les suggestions et les légendes sur de vraies données.
- [ ] Essayer avec un lecteur d'écran et sans souris.
- [ ] Se connecter avec deux personnes qui n'ont pas les mêmes droits sur une même carte.

## 5. Risques

| Risque | Signe | Parade |
| --- | --- | --- |
| Le SDK demande une politique de sécurité plus large que prévu | 3.1a, étape 4 | Permission la plus petite, jamais sur `/render` ; relecture avant fusion |
| Les fichiers de caractères produits ici sont refusés par le SDK | essai de 3.7c | Étiquettes désactivées avec leur raison |
| `signIn` n'est pas documenté : une montée du SDK peut le changer | test de garde rouge | Version exacte, essais rejoués à chaque montée |
| La requête d'impression du SDK diffère de celle des essais | relevé de 3.8a | L'intercepteur corrige ; sinon corps écrit à la main pour les cartes simples |
| Quatre cartes et l'éditeur dépassent la mémoire du poste | 620 à 640 Mo relevés avec deux cartes | Une seule vue ouverte à la fois hors travail |
| La CI n'a pas de carte graphique : ses durées sont fausses | relevés instables | Relevés non bloquants, sauf l'INP de 3.3b |
| La phase 2 tarde sur l'écran de l'éditeur | 2.13c, 2.11b non fusionnées | Dix tâches et plus avancent sans elle |

## 6. Ce qui n'est pas couvert

| Point | Raison |
| --- | --- |
| Prédominance, croisement de deux champs, langage naturel | second lot |
| Limite de quatre impressions au total | question 4 |
| Impression sans navigateur, travaux longs | phase 4 |
| Profil PDF accessible complet | phase 5 ; la carte en SVG est prête |
| Encart posé **sur** une carte | demande le placement libre, phase 4 ; ici, à côté |
| Couches image, scènes 3D ajoutées à la main | seules les couches d'entités sont demandées |

## 7. À faire hors du plan

- Relire les signatures marquées « à vérifier » quand 2.2b, 2.7a, 2.8b, 2.9c, 2.10a, 2.12b et 2.13b sont fusionnées.
- Demander à 2.13b si elle modifie `overlay.ts`, `printer/verify.ts` ou `exports/routes.ts` : 3.8b les possède.
- Demander à 2.9c de laisser à `preflight` une liste `infos` que 3.8c peut remplir.
- Vérifier que 2.12b crée bien `packages/data/src/portal`.
