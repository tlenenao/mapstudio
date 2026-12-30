# MapStudio : plan maître, phases 0 à 6

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development. Ce fichier fixe les phases, tâches, dépendances et critères de sortie. Les plans détaillés des phases sont écrits, à lire comme une archive (ADR-19).

**Goal:** une application web autonome qui produit en quelques minutes une infographie à partir de couches ArcGIS Enterprise 11.5 et l'exporte en qualité d'impression.

**Architecture:** le navigateur interroge les données avec le jeton de l'utilisateur ; un service Node stocke les définitions et pilote les travaux ; un conteneur de rendu isolé produit les fichiers. Une définition JSON, modifiée par patchs, est la seule source de vérité.

**Tech Stack:** TypeScript strict, React, React Aria Components, Zustand + Immer, Zod, modules d3, TipTap, @arcgis/core, ArcGIS REST JS, Fastify, Kysely, PostgreSQL (qui tient aussi la file des travaux, dans une table), Playwright, pdf-lib, Ghostscript.

## Global Constraints

- `@arcgis/core` importé seulement dans `packages/map` ; ArcGIS REST JS seulement dans `packages/data` et `packages/auth`.
- Aucun jeton ni ligne de données dans le service de rendu ou le module passerelle.
- TDD strict : test rouge, code minimal, test vert ; horloge, aléa et réseau figés. Couverture ≥ 90 % sur `core` et `data`.
- Budgets : bibliothèque ≤ 150 Ko, éditeur ≤ 350 Ko (compressés, hors SDK) ; INP ≤ 200 ms ; PDF A4 < 15 s, A3 < 60 s.
- Accessibilité WCAG 2.1 AA ; chaque geste au pointeur a un équivalent clavier.
- Dépôt agnostique : aucun nom d'organisation, de territoire, d'hôte ou de personne ; toute configuration en variables d'environnement.
- CI verte avant fusion et après fusion ; une seule fusion à la fois ; aucun test désactivé pour passer au vert.
- Code en anglais, interface en français, textes centralisés.

## Exécution

- Une tâche = un sous-agent neuf, un worktree, une branche `phase-N/<id>`, une base `mapstudio_<id>`, une plage de 10 ports à partir de `21000 + 10 × voie` (sous la plage éphémère de Linux).
- Deux tâches de même **zone** ne tournent jamais ensemble.
- Voies = min((cœurs − 2) ÷ 2 ; (mémoire libre en Go − 4) ÷ 3), arrondi à l'inférieur, borné à [1 ; 6], recalculé à chaque phase. Sur une machine partagée, le quota accordé par les travaux prioritaires est un plafond supplémentaire.
- Fin de phase : critère de sortie mesuré, étiquette `phase-N` sur une `main` verte (seule `phase-0` a été posée), bilan publié, puis phase suivante sans arrêt (ADR-67). Les critères qui exigent une personne restent ouverts jusqu'à la recette finale.

L'état de chaque tâche des phases 2 à 6 est à la fin : « [État au 30 décembre 2026](#état-au-30-décembre-2026) ».

## Phase 0 : socle et spikes

Détail : `2026-12-24-phase-0.md`. **Sortie :** CI verte sur un projet vide, conteneurs démarrés en CI, résultats S1 à S8 consignés en ADR.

## Phase 1 : socle fluide (I1)

Détail : `2026-12-24-phase-1.md`. **Sortie :** une page A4 réelle créée et exportée dans les budgets ; un PDF/X accepté par un imprimeur.

| Id | Tâche | Dépend de | Zone |
| --- | --- | --- | --- |
| 1.1 | Schémas Zod de la définition (pages, blocs, demandes), unités mm, migrations | phase 0 | core/schema |
| 1.2 | Historique par patchs RFC 6902, annuler/rétablir | 1.1 | core/history |
| 1.3 | Moteur de grille, emplacements, densités | 1.1 | core/layout |
| 1.4 | OAuth2 PKCE, rafraîchissement, reconnexion, serveur OAuth simulé (ADR-15, ADR-69) | phase 0 | auth |
| 1.5 | Capacités des couches et planificateur de requêtes | 1.1 | data/planner |
| 1.6 | Exécution, cache par empreinte, annulation, Workers | 1.5 | data/runtime |
| 1.7 | Moteur graphique SVG : échelles, axes, nombres, formes de base du lot 1 | 1.1 | core/charts |
| 1.8 | Coupures de ligne figées et césure | 1.1, 1.3, 1.7, 1.9, S4 | core/text, app/text |
| 1.9 | Jetons de style, composants d'interface accessibles, socle de l'application, budgets de poids et licences contrôlés en CI | 1.1 | ui, app/shell, core/security |
| 1.10 | Base, migrations réversibles, API définitions, versions, verrou d'édition | 1.1, 1.2, 1.9 | server, core/api |
| 1.11 | Page, sélection, glisser, redimensionner, repères, équivalents clavier | 1.2, 1.3, 1.8, 1.9, S6 | app/editor, app/page |
| 1.12 | Session, données, blocs chiffre et graphique, bloc de sources | 1.4, 1.6, 1.7, 1.8, 1.10, 1.11 | app/blocks |
| 1.12b | Édition des textes (TipTap) | 1.12 | app/blocks |
| 1.13 | Brouillon local, sauvegarde incrémentale, reprise | 1.2, 1.4, 1.10, 1.11, 1.12 | app/persistence |
| 1.14 | Route `/render`, PDF standard, PNG, SVG | 0.10, 1.10, 1.12, 1.13 | render, server/exports, app/render |
| 1.14b | Profil PDF accessible, séparé du PDF standard (ADR-50) | 1.14, S7 | render |
| 1.15 | Superposition des cartes en trois couches, dans le PDF standard et le profil imprimeur | 1.14b, S1 | render, app/page |
| 1.16 | Profil imprimeur PDF/X-4 | 0.10, 1.15, S2 | render |
| 1.17 | Quinze scénarios chronométrés | 1.12b, 1.13, 1.14, S6 | e2e |
| 1.18 | Contrôle croisé : une même page à lignes figées passe le PDF standard, le PDF accessible et la conversion PDF/X-4, essayés séparément jusqu'ici | 1.8, 1.14b, 1.16, S7 | render |

## Phase 2 : quatre clics et élégance (I2)

**Sortie :** 4 infographies sur 5 publiables après 5 minutes de retouche.

| Id | Tâche | Dépend de | Zone |
| --- | --- | --- | --- |
| 2.1 | Système de design complet, trois habillages | phase 1 | ui |
| 2.2 | Catalogue d'indicateurs versionné, écran de gestion à onglets ; ce qu'il reçoit passe par `bounded` (1.1) | phase 1 | server, app/admin |
| 2.3 | Zonages déclarés par configuration, couches de référence | 2.2 | data/zoning |
| 2.4 | Moteur de faits et notation | 2.2 | core/facts |
| 2.5 | Textes types à trous | 2.4 | core/text |
| 2.6 | Reste du catalogue graphique du lot 1, annotations, petits multiples ; comparaison à date, données provisoires signalées (ADR-56) | phase 1 | core/charts |
| 2.7 | Petites cartes schématiques SVG | 2.3, 2.6 | core/charts |
| 2.8 | Huit gabarits × densités × habillages × formats ; tailles préférées qui suivent la forme de la page (bandes en paysage), titre et sous-titre empilés dans `banner`, `side` vide qui laisse 20 % de la page en blanc (constats de 1.3) | 2.1, 2.6 | templates |
| 2.9 | Règles de composition et contrôles qualité ; masquage contrôlé entre les blocs d'une page, dont un taux à côté des effectifs de son numérateur ou de son dénominateur : un groupe ou un total masqué dans un bloc l'est dans les autres ; taux proches de 100 % (ADR-53) ; une comparaison masquée et une comparaison absente sont toutes deux `previous: null`, à distinguer si un contrôle en dépend | 2.8 | core/quality |
| 2.10 | Parcours P1 et trois variantes | 2.4, 2.5, 2.8 | app/create |
| 2.11 | Données saisies, import CSV et Excel ; d'abord, `data` devient une union étiquetée, avec migration du schéma ; traiter une modification plus lourde que la limite du service (2 Mo), qui ne se coupe pas : 4,9 Mo pour un tableau plein de textes longs | phase 1 | app/import |
| 2.12 | Habillages d'organisation, import de thème Experience Builder | 2.1, S3 | app/themes |
| 2.13 | Pictogrammes, images nettoyées, formes, QR code ; export d'un seul bloc en SVG | 2.1 | app/blocks |

## Phase 3 : cartes (I3)

**Sortie :** carte exportée conforme à l'aperçu pour chaque type de style. Critère humain : fluidité et INP mesurés sur le poste type avec deux cartes vivantes ; au-delà de 200 ms à la recoloration, la règle des deux cartes est revue (ADR-71).

| Id | Tâche | Dépend de | Zone |
| --- | --- | --- | --- |
| 3.1 | Adaptateur carte, cadres, deux cartes vivantes au plus ; inscription du jeton et gardes du SDK dans `packages/map` (ADR-69), sur `freshToken`, `refresh` et l'état `lost` de 1.4 ; ressources du SDK hébergées par l'application (`config.assetsPath`), aucune requête vers un hôte tiers ; ni pause ni redessin des cartes pendant un geste sur un bloc, vérifiés par test ; poids du SDK suivi à part (ADR-31, ADR-71) | 1.4, phase 2 | map/view |
| 3.2 | StyleSpec, règles de sémiologie et d'imprimabilité | phase 2 | core/style |
| 3.3 | StyleSpec vers renderer par smart mapping ; changement de style appliqué d'abord aux blocs, puis aux cartes une fois l'interaction finie : règle déduite de S6, jamais essayée, donc à tester, gestes enchaînés compris (ADR-71) | 3.1, 3.2 | map/style |
| 3.4 | Suggestions en un clic et panneau léger | 3.3 | app/map |
| 3.5 | Politique de style et bibliothèque de styles | 3.2 | server |
| 3.6 | Légende, échelle, attributions | 3.3 | app/legend |
| 3.7 | Fonds, ajout de couches, étiquettes, JSON expert validé ; fichier de caractères des étiquettes hébergé (`config.fontsUrl`) et signalé s'il manque. **Droit de le redistribuer non établi** : ni dans le dépôt ni dans une image avant confirmation, sinon autre source (ADR-71) | 3.4, 3.5 | app/map |
| 3.8 | Impression MAP_ONLY, cache, aperçu d'impression | 3.3, 3.6 | map/print |

**État (2026-12-30) :** les 8 types de style, de l'éditeur au PDF, sont comparés en CI contre un faux service (`maps-exit.spec.ts`). Dix services d'impression publics, dont trois en 11.5, ont été essayés sans connexion. Service d'impression de l'organisation : **non vérifié**.

## Phase 4 : vie des infographies (I4)

**Sortie :** pilote de 4 à 6 semaines avec 5 à 10 auteurs ([trousse](../../pilot.md)).

**État :** ouverte. Le pilote et les [essais sur un vrai Portal](../../real-portal.md) ne sont pas faits ; aucun critère humain n'est déclaré atteint.

| Id | Tâche | Dépend de | Zone |
| --- | --- | --- | --- |
| 4.1 | Bibliothèque, partages par groupe, droits des lecteurs ; bandeau dans un navigateur non garanti (ADR-25) | phase 3 | server, app/library |
| 4.2 | Versions nommées, éditions figées | 4.1 | server |
| 4.3 | Mode avancé : formulaires générés depuis les schémas ; palette de commandes | phase 3 | app/advanced |
| 4.4 | Placement libre, rotation, empilement ; sélection multiple, alignement, répartition, groupes, duplication, copier-coller, reprise du style | 4.3 | app/editor |
| 4.5 | Actualisation à la connexion | 4.2 | app/refresh |
| 4.6 | Travaux longs et jeton délégué chiffré ; autorisation propre à chaque travail, écrans de lancement et de déconnexion (ADR-70) ; coupures de ligne sans navigateur (ADR-68) ; exports A3 et multipages délégués, avancement par étapes (ADR-60). Close seulement après l'essai, sur un Portal réel, de la révocation du jeton d'un travail | 1.8, 4.2, S8 | server/jobs, render, app/jobs |
| 4.7 | Séries et planche de vignettes | 4.6 | app/series |
| 4.8 | Modèles de document | 4.1 | server, app/models |
| 4.9 | Corbeille, transfert, notifications, journal d'audit | 4.1 | server, app/library |
| 4.10 | Widget d'entrée Experience Builder et contrat d'URL | 4.1 | widget |

## Phase 5 : industrialisation (I5)

**Sortie :** mise en service générale.

| Id | Tâche | Dépend de | Zone |
| --- | --- | --- | --- |
| 5.1 | Documents multipages, gabarit Dossier | phase 4 | core/layout, app/editor |
| 5.2 | Mode atlas | 5.1 | server/jobs, app/atlas |
| 5.3 | Profil archive ; profil accessible étendu aux documents multipages | 1.14b, 5.1, S7 | render |
| 5.4 | Corrections d'accessibilité après audit | 5.1 | ui, app |
| 5.5 | Sauvegardes, restauration testée, supervision, quotas ; mesures anonymes de performance (ADR-17) | phase 4 | server/ops |
| 5.6 | Prise en main, exemples, guide | 5.2 | app/onboarding |

## Phase 6 : assistant (lot 2)

**Sortie :** 85 % d'actions conformes au premier tour ; interrupteur coupé par défaut.

| Id | Tâche | Dépend de | Zone |
| --- | --- | --- | --- |
| 6.1 | Catalogue d'actions typées et JSON Schema | phase 5 | core/actions |
| 6.2 | Passerelle, fournisseur simulé par défaut, sans jeton | 6.1 | server/gateway |
| 6.3 | Fournisseurs compatibles OpenAI, garde-fou de portail | 6.2 | server/gateway |
| 6.4 | Boucle de validation, réparation unique, aperçu | 6.1 | app/assistant |
| 6.5 | Panneau, barre de commande, application par action | 6.4 | app/assistant |
| 6.6 | Styles de carte en langage naturel, rédaction à trous | 6.4 | app/assistant |
| 6.7 | Jeux d'évaluation : 50 infographies, 40 styles, 60 commandes | 6.3 | evals |

## État au 30 décembre 2026

« Fait » veut dire : fusionné dans `main`, contrôlé par la CI. Rien ici ne remplace l'avis d'une personne. **Aucune des phases 1 à 6 n'est close** : chacune attend au moins un critère humain. Ce qui reste à faire, dans l'ordre, est dans « [Reprendre le projet](../../handoff.md) ».

| Tâche | État |
| --- | --- |
| Phase 1 | Tâches faites |
| Sortie de la phase 1 | **Ouverte** : PDF/X accepté par un imprimeur, page réelle sur le Portal cible, poste type, audit |
| 2.1 à 2.13 | Faites. Le seuil de protection (2.9) attend la relecture d'une personne |
| Sortie de la phase 2 | **Ouverte** : 4 infographies sur 5 publiables, gabarits et mots-clés relus |
| 3.1 à 3.8 | Faites, contre un faux service, puis essayées sur 10 services d'impression publics sans connexion, versions 10.7.1 à 12.1 |
| Sortie de la phase 3 | **Ouverte** : les huit types de cartes sont contrôlés de l'éditeur au fichier ; service d'impression de l'organisation et poste type non vérifiés |
| 4.1, 4.2, 4.5, 4.8, 4.9, 4.10 | Faites. Le widget n'a jamais été installé |
| 4.3, 4.4 | Faites. Avec une donnée à seuil, filtre et statistique propre sont refusés |
| 4.6 | Faite pour l'atlas. **Manque l'export A3 délégué** : le plan le demande, le service répond `unsupported`. Révocation du jeton non essayée sur un vrai Portal |
| 4.7 | Faite |
| Sortie de la phase 4 | **Ouverte** : pilote et essais sur un vrai Portal |
| 5.1 | Faite |
| 5.2 | Faite : un PDF, ou un par entité dans un ZIP ; ordinaire, pour imprimeur, ou accessible si la page n'a pas de carte. Aucun imprimeur n'a vu de fichier. 100 pages en 12 min 42, impression simulée |
| 5.3 | Faite : le PDF accessible est aussi un PDF/A-2u |
| 5.4 | Contrôle de chaque écran et pages d'information : faits. P1 à P7 au clavier seul : contrôlés. Corrections après audit : l'audit n'est pas commandé |
| 5.5, 5.6 | Faites |
| Sortie de la phase 5 | **Ouverte** : audit, imprimeur, et décision d'ouvrir |
| 6.1 à 6.6 | Faites, avec des réponses simulées |
| 6.7 | Jeux d'évaluation (162 demandes) et commande de mesure faits. **Aucun vrai modèle mesuré** |
| Sortie de la phase 6 | **Ouverte** : taux de 85 % non mesuré, accord et revues non faits. L'assistant reste éteint par défaut |
