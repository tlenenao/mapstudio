# Registre des décisions d'architecture

Une décision ne se modifie jamais : elle est remplacée ou amendée par une nouvelle ADR qui la cite.
Seule la ligne Statut de l'ancienne change alors, pour pointer vers la nouvelle. Une amendée reste valable pour le reste.

Un spike complète l'ADR visée par une section datée « Résultat du spike » : mesures, règles d'application, points non vérifiés. S'il change la décision, il faut une nouvelle ADR.

Nouvelle ADR : numéro suivant, fichier `NNNN-titre-en-anglais.md`, texte en français, sections Statut, Contexte, Décision, Conséquences, et Écartées si des alternatives ont été étudiées. L'ajouter ici. Vocabulaire neutre : [ADR-63](0063-organisation-agnostic-repository.md).

| N° | Titre | Statut |
| --- | --- | --- |
| 01 | [Front autonome, SDK cantonné à la carte](0001-standalone-front-end.md) | acceptée, amendée par [ADR-78](0078-browser-components-first.md) (base des composants accessibles) |
| 02 | [Données lues par le navigateur, sans compte de service](0002-browser-side-data-access.md) | acceptée, amendée par [ADR-60](0060-delegated-token-jobs.md) pour les travaux longs |
| 03 | [Grille automatique, placement libre en mode avancé](0003-automatic-grid-free-placement.md) | acceptée |
| 04 | [Une page d'abord, plusieurs pages en phase 5](0004-single-page-first.md) | acceptée |
| 05 | [Profil imprimeur PDF/X-4 dès la phase 1](0005-print-shop-profile.md) | acceptée, en écart avec la recommandation initiale (attendre un besoin confirmé) ; spike S2 : conversion possible, critère non atteint tel quel, avis d'un imprimeur requis |
| 06 | [Verrou d'édition et versions](0006-edit-lock-and-versions.md) | acceptée |
| 07 | [Habillages fixes, habillages d'organisation et import de thème](0007-themes-and-theme-import.md) | acceptée, étend la recommandation initiale (trois habillages fixes) ; spike S3 : couleurs lues, polices par leur nom seulement |
| 08 | [Couleurs de la charte par défaut, libres en mode avancé](0008-brand-colors-by-default.md) | acceptée |
| 09 | [Une seule bibliothèque de pictogrammes libre](0009-single-icon-library.md) | acceptée |
| 10 | [Petites cartes schématiques en SVG](0010-schematic-svg-maps.md) | acceptée |
| 11 | [Cartes incrustées par superposition PDF](0011-pdf-map-overlay.md) | acceptée, en écart avec la recommandation initiale (SVG par défaut, arbitré par une expérience) ; spike S1 : seuil tenu sur un service 12.1, à confirmer en 11.5 |
| 12 | [État de l'éditeur avec Zustand et Immer](0012-editor-state.md) | acceptée ; spike S6 : 60 images/s au glisser en CI, poste type non mesuré |
| 13 | [Accès à la base avec Kysely](0013-database-access.md) | acceptée |
| 14 | [Texte riche avec TipTap](0014-rich-text-editor.md) | acceptée |
| 15 | [Jeton en mémoire et sessionStorage](0015-token-storage.md) | acceptée, précisée par [ADR-69](0069-own-sign-in-module.md) ; spike S5, simulé : connexion fonctionnelle, jeton de rafraîchissement lisible par un script injecté |
| 16 | [Origine dédiée derrière un proxy inverse](0016-dedicated-origin.md) | acceptée ; complétée après les spikes S5 et S8, simulés |
| 17 | [Mesures de fluidité anonymes](0017-anonymous-performance-metrics.md) | acceptée |
| 18 | [Actions du modèle contraintes par JSON Schema](0018-schema-constrained-model-output.md) | acceptée |
| 19 | [Plan unique découpé en phases](0019-single-phased-plan.md) | acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (plus d'arrêt en fin de phase) |
| 20 | [Spikes jetables en phase 0](0020-disposable-spikes.md) | acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (spike en échec) |
| 21 | [Réponses enregistrées et contrôle nocturne anonyme](0021-recorded-portal-responses.md) | acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (données versionnées, recette du Portal cible) |
| 22 | [Revue humaine en fin de phase](0022-human-review-per-phase.md) | acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (validation humaine regroupée à la fin) |
| 23 | [Règles TDD et définition de « fini »](0023-tdd-and-definition-of-done.md) | acceptée, prise par défaut |
| 24 | [Code interne, dépôt toujours propre](0024-internal-source-code.md) | acceptée, amendée par [ADR-62](0062-temporary-github-forge.md) ; en écart avec la recommandation initiale (publication sous licence libre après la mise en service) |
| 25 | [Edge et Chrome récents uniquement](0025-supported-browsers.md) | acceptée |
| 26 | [Polices libres par défaut](0026-open-default-fonts.md) | acceptée, prise par défaut |
| 27 | [Un seul thème pilote](0027-single-pilot-theme.md) | acceptée |
| 28 | [Moteur graphique SVG sur modules d3](0028-custom-svg-charts.md) | acceptée |
| 29 | [PostgreSQL dans son propre conteneur](0029-dedicated-postgresql.md) | acceptée |
| 30 | [Un service Node et un conteneur de rendu](0030-one-service-one-renderer.md) | acceptée, précisée par [ADR-39](0039-tokenless-gateway.md) |
| 31 | [Front léger et budgets de poids](0031-lightweight-front-end.md) | acceptée ; spike S6 : 179 Ko sans le SDK pour une page d'essai ; éditeur complet non mesuré |
| 32 | [Coupures de ligne figées](0032-frozen-line-breaks.md) | acceptée, amendée par [ADR-68](0068-line-breaks-without-browser.md) (calcul sans navigateur ouvert) ; spike S4 : seuil tenu avec un figement étendu |
| 33 | [Assistant sur un serveur de modèle interne](0033-internal-model-server.md) | remplacée par [ADR-42](0042-pluggable-model-provider.md) |
| 34 | [Mentions au choix de l'auteur](0034-publication-notices.md) | acceptée, en écart avec la recommandation initiale (mentions et licence imposées) |
| 35 | [Accessibilité : conformité WCAG 2.1 AA complète](0035-accessibility-target.md) | acceptée |
| 36 | [Protection des données et contrôle de l'assistant](0036-data-protection-and-ai-oversight.md) | acceptée, prise par défaut |
| 37 | [Pas de relecture visuelle par le modèle](0037-no-visual-model-review.md) | acceptée, prise par défaut |
| 38 | [Versions figées en phase 0](0038-pinned-versions.md) | acceptée, prise par défaut |
| 39 | [Passerelle sans jeton dans le service](0039-tokenless-gateway.md) | acceptée, prise par défaut ; précise [ADR-30](0030-one-service-one-renderer.md) |
| 40 | [Administration en un écran à onglets](0040-single-admin-screen.md) | acceptée, prise par défaut |
| 41 | [Mesure fiable des budgets de fluidité](0041-reliable-performance-budgets.md) | acceptée, prise par défaut ; amendée par [ADR-62](0062-temporary-github-forge.md) tant que la CI est hébergée ; spike S6 : critères de mesure précisés |
| 42 | [Fournisseur de modèle interchangeable, simulé par défaut](0042-pluggable-model-provider.md) | acceptée, remplace [ADR-33](0033-internal-model-server.md) |
| 43 | [Modèles de document créés par les auteurs](0043-author-document-templates.md) | acceptée |
| 44 | [Fond, couches, rendu et étiquettes réglables](0044-map-customization.md) | acceptée |
| 45 | [Pas de circuit de validation](0045-no-approval-workflow.md) | acceptée, en écart avec la recommandation initiale |
| 46 | [Lecteurs servis selon leurs propres droits](0046-reader-permissions.md) | acceptée, en écart avec la recommandation initiale |
| 47 | [Données saisies ou importées](0047-manual-data.md) | acceptée |
| 48 | [Pas d'environnement de recette](0048-production-only.md) | acceptée, en écart avec la recommandation initiale |
| 49 | [Projection des cartes](0049-map-projection.md) | acceptée ; reprojection à l'impression essayée par le spike S1 ([ADR-11](0011-pdf-map-overlay.md)) |
| 50 | [Profil PDF accessible distinct](0050-accessible-pdf-profile.md) | acceptée ; spike S7 : conforme selon veraPDF, audit humain requis |
| 51 | [Éditions figées en PDF/A-2u](0051-archival-format.md) | acceptée ; spike S7 : conforme selon veraPDF |
| 52 | [Pas d'export bureautique ni CSV](0052-no-office-export.md) | acceptée |
| 53 | [Seuil de diffusion par indicateur](0053-disclosure-threshold.md) | acceptée, en écart avec la recommandation initiale |
| 54 | [Zonages déclarés](0054-declared-zonings.md) | acceptée, précisée par [ADR-63](0063-organisation-agnostic-repository.md) |
| 55 | [Valeurs de référence toujours calculées](0055-computed-references.md) | acceptée, en écart avec la recommandation initiale |
| 56 | [Comparaison de l'année en cours](0056-current-year-comparison.md) | acceptée, variante de la recommandation initiale |
| 57 | [Notifications dans l'application seulement](0057-in-app-notifications.md) | acceptée, prise par défaut |
| 58 | [Mode atlas par zonage](0058-atlas-mode.md) | acceptée |
| 59 | [Valeurs par défaut du service](0059-service-defaults.md) | acceptée, prise par défaut |
| 60 | [Travaux longs sur le serveur avec jeton délégué](0060-delegated-token-jobs.md) | acceptée, amende [ADR-02](0002-browser-side-data-access.md) ; amendée par [ADR-68](0068-line-breaks-without-browser.md) (coupures de ligne) et [ADR-70](0070-separate-job-authorization.md) (autorisation propre à chaque travail) |
| 61 | [Développement natif sous Windows, sans Docker](0061-native-windows-development.md) | remplacée par [ADR-66](0066-linux-wsl-development.md) |
| 62 | [GitHub temporaire, puis forge interne](0062-temporary-github-forge.md) | acceptée, amende [ADR-24](0024-internal-source-code.md) et [ADR-41](0041-reliable-performance-budgets.md) ; amendée par [ADR-67](0067-autonomous-execution.md) (images, validation) |
| 63 | [Dépôt agnostique de l'organisation](0063-organisation-agnostic-repository.md) | acceptée ; précise [ADR-54](0054-declared-zonings.md) |
| 64 | [Voies parallèles selon la machine](0064-parallel-lanes.md) | acceptée, amendée par [ADR-66](0066-linux-wsl-development.md) (quota du poste partagé) |
| 65 | [CI suivie jusqu'au vert](0065-ci-green-before-merge.md) | acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (échecs répétés) |
| 66 | [Développement sous WSL 2](0066-linux-wsl-development.md) | acceptée, remplace [ADR-61](0061-native-windows-development.md) ; amende [ADR-64](0064-parallel-lanes.md) |
| 67 | [Exécution autonome jusqu'à la livraison](0067-autonomous-execution.md) | acceptée, amende [ADR-19](0019-single-phased-plan.md), [ADR-20](0020-disposable-spikes.md), [ADR-21](0021-recorded-portal-responses.md), [ADR-22](0022-human-review-per-phase.md), [ADR-62](0062-temporary-github-forge.md) et [ADR-65](0065-ci-green-before-merge.md) |
| 68 | [Coupures de ligne sans navigateur ouvert](0068-line-breaks-without-browser.md) | acceptée, amende [ADR-32](0032-frozen-line-breaks.md) et [ADR-60](0060-delegated-token-jobs.md) |
| 69 | [Module de connexion propre à MapStudio](0069-own-sign-in-module.md) | acceptée, précise [ADR-15](0015-token-storage.md) ; essayée en simulation seulement |
| 70 | [Autorisation propre à chaque travail long](0070-separate-job-authorization.md) | acceptée, amende [ADR-60](0060-delegated-token-jobs.md) ; essayée en simulation seulement |
| 71 | [Cartes vivantes dans l'éditeur](0071-live-maps-in-editor.md) | acceptée ; spike S6 : glisser tenu en CI, INP de 200 ms non atteint sur la session, poste type non mesuré ; style différé non essayé |
| 72 | [Définition en version 2, et brouillons d'une version antérieure](0072-definition-version-2.md) | acceptée |
| 73 | [Masquage des petits effectifs dans un tableau croisé](0073-masking-over-two-groupings.md) | remplacée par [ADR-76](0076-one-grouping-per-page.md) |
| 74 | [Redistribution du SDK des cartes](0074-map-sdk-redistribution.md) | proposée ; attend la réponse du propriétaire, publication du SDK non autorisée |
| 75 | [Appliquer un style sans gêner](0075-style-without-disturbing.md) | acceptée, précise [ADR-71](0071-live-maps-in-editor.md) ; poste type non mesuré |
| 76 | [Petits effectifs : une seule répartition par page, et des groupes réunis](0076-one-grouping-per-page.md) | acceptée, remplace [ADR-73](0073-masking-over-two-groupings.md) |
| 77 | [Ce qui part vers le fournisseur de l'assistant, champ par champ](0077-assistant-context.md) | acceptée, précise [ADR-36](0036-data-protection-and-ai-oversight.md), [ADR-39](0039-tokenless-gateway.md) et [ADR-42](0042-pluggable-model-provider.md) ; aucun fournisseur réel essayé |
| 78 | [Composants du navigateur quand ils rendent le même service](0078-browser-components-first.md) | acceptée, amende [ADR-01](0001-standalone-front-end.md) ; Firefox, Safari et lecteur d'écran non essayés |
