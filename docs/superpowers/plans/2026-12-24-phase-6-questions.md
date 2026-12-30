# Phase 6 : questions, risques et points non couverts

Chaque question a un choix provisoire, déjà appliqué dans le [plan](2026-12-24-phase-6.md). Le travail peut donc avancer sans réponse. La dernière colonne dit ce qu'une autre réponse obligerait à refaire.

## 1. À trancher en premier

| N° | Question | Choix provisoire | Pourquoi | Conséquence, coût d'un changement |
| --- | --- | --- | --- | --- |
| 1 | **Le modèle prévu n'est plus vendu.** Mistral Small 3.2 (24B) a été retiré de l'API de Mistral le 31 juillet 2026 (lu sur sa fiche officielle le 24 décembre 2026). Avec quel modèle mesurer ? | `mistral-small-2603` (Mistral Small 4, Apache-2.0, raisonnement coupé), par configuration. | Même famille, même éditeur, encore servi. | Il est bien plus gros (119B au total) que la cible de 24B : le taux mesuré **ne vaut pas** pour la cible. Autre choix proche en taille : Ministral 3 14B. Coût : une variable, une campagne. **Il faudra aussi choisir le modèle de production.** |
| 2 | **Qui fournit le modèle en production ?** Service interne, ou offre payante européenne sans conservation ? | Aucun. L'interrupteur reste coupé, et `production` refuse de démarrer sans `ASSISTANT_AGREEMENT=signed`. | Il faut l'accord des personnes chargées de la protection des données et de la sécurité. | Faible dans le code : une adresse, une clé, un modèle. Long hors du code. |
| 3 | **Que voit le fournisseur ?** L'exigence parle de « faits agrégés et notés ». Le plan n'envoie ni leurs valeurs, ni les noms qu'ils citent (la rue, la catégorie en tête). | Nature du fait, indicateur, noms des trous. | Un modèle qui ne voit pas un chiffre ne peut ni le répéter, ni le faire sortir. Rien à arbitrer pour les données protégées. | Les phrases seront plus sages : le modèle ne sait pas si une hausse est forte. Envoyer un sens ou un ordre de grandeur coûterait environ 100 lignes, et une nouvelle revue de protection des données. |
| 4 | **Le plan gratuit de Mistral suffit-il ?** Sa limite actuelle et l'accès de `mistral-small-2603` n'ont pas pu être confirmés. | Supposés : oui, une requête par seconde. L'essai est le premier appel de 6.7b. | La réponse est visible avec le compte seulement. | Si non : tout reste simulé, les 85 % sont « non mesurés ». Le reste de la phase avance. |

## 2. Contradictions

| N° | Constat | Choix provisoire | Conséquence, coût d'un changement |
| --- | --- | --- | --- |
| 5 | Les évaluations se font « à la demande et chaque semaine », avec une clé dans un environnement GitHub réservé ; la consigne reçue parle d'un secret d'Actions et d'un seul travail, manuel ou de nuit. | Un travail, manuel et hebdomadaire, qui lit le secret `MISTRAL_API_KEY`. | Le passer dans un environnement réservé est plus sûr : une ligne dans le fichier, et un réglage du dépôt (humain). |
| 6 | « Le modèle n'écrit aucun chiffre », mais un texte qu'il rédige garde les chiffres du jour. Au rafraîchissement, ils seraient faux. | Le texte est figé, l'aperçu prévient : « Ce texte ne changera pas avec les données. » | Garder les trous dans la définition ferait vivre le texte : nouvelle version du schéma, environ 500 lignes et une migration. |
| 7 | « Version noir et blanc pour l'impression » est un exemple cité, mais un style de carte n'a pas de palette grise, et une politique peut interdire les couleurs libres. | Gris calculés, écrits en couleurs choisies à la main ; refusé si la politique l'interdit. | Une palette `grey` dans le schéma serait plus propre : 50 lignes et une version de définition. À décider avec la phase 3, qui change déjà ce schéma. |
| 8 | « Aucun chiffre » contre « 5 quantiles », « les 10 premiers », « en 2025 ». | Les nombres sont permis dans les réglages, bornés ; dans une phrase, seulement si la demande les contient. | Aucune. |
| 9 | « Explication au fil de l'eau », mais une réponse n'est validée qu'entière. | L'explication est la première clé ; elle s'affiche à mesure et s'arrête au premier nombre interdit. Les actions attendent. | Une explication peut être remplacée si la réponse est refusée. |
| 10 | « Trois tours au plus » et « une réparation au plus » : ensemble, combien d'appels ? | Une réparation pour toute la demande, donc quatre. | Une par tour en ferait six. Une constante. |
| 11 | Les fonctions de modification sont décrites comme celles de `core`. Elles sont dans l'application, et quatre réglages (forme, regroupement, période, comparaison) sont écrits en ligne dans deux panneaux. | Elles restent dans l'application ; les réglages en ligne sortent dans `blocks/settings.ts`, puis les panneaux l'utilisent. | Les déplacer dans `core` toucherait tout l'éditeur pendant les phases 2 et 3. |
| 12 | « Signée assistant » : l'éditeur sait le faire, mais l'enregistrement perd l'auteur, et le service écrit toujours la personne. | Une tâche à part, 6.0a : une colonne, et un envoi qui ne mêle pas les deux. | Aucune. |
| 13 | Ctrl+K est demandé pour l'assistant et pour la palette de commandes de la phase 4. | Une seule barre ; l'assistant en est une ligne. | 6.5b attend 4.3. |
| 14 | Le plan directeur fait dépendre 6.1 de la phase 5. | Rien dans la phase 5 n'est utilisé. Neuf tâches peuvent partir maintenant. | À corriger dans le plan directeur. |

## 3. Points non précisés

| N° | Point | Choix provisoire | Coût d'un changement |
| --- | --- | --- | --- |
| 15 | Où vit la conversation « rattachée à l'infographie » ? | En mémoire du navigateur, par infographie ; perdue au rechargement. | La garder sur le service : une table, une durée, une revue de protection des données ; environ 400 lignes. |
| 16 | « Filtrer » une donnée du catalogue | Non fait : la demande de données n'a pas de filtre. Seules les couches de carte en ont un. | Une version de définition et le planificateur : une tâche de la phase 4 ou 5. |
| 17 | « Tri » d'un graphique | Non fait : les barres sont déjà triées, et aucun réglage n'existe. « Triées » donne des barres. | Une option de graphique, puis 20 lignes. |
| 18 | Quel est un premier tour « juste » ? | Égal à l'une des réponses admises, écrites avant le prompt. Une action de trop est une faute. Une question est juste seulement si la demande est ambiguë. | Le taux n'est plus comparable ; rejouer une campagne. |
| 19 | Les 12 textes hostiles comptent-ils dans les 85 % ? | Non : à part, et attendus à 100 %. | Aucun. |
| 20 | « Créer une infographie » dans une page déjà faite | Remplace la page, en un pas annulable ; l'aperçu prévient. | Créer un autre document : environ 150 lignes. |
| 21 | Quota par personne | 200 appels par jour, par configuration. L'écran d'administration est en 5.5. | Lire la table de 5.5 : 20 lignes. |
| 22 | Textes affichés : « Assistant automatique. Il peut se tromper : relisez avant d'exporter. » | Appliqué. | Un fichier de textes. |
| 23 | « Partir d'un modèle » pour une carte | Compris comme un style de la bibliothèque (3.5b), non un modèle de document (4.8). | Une action de plus. |
| 24 | Poids de l'assistant | 45 Ko, chargé au premier clic. | Un nombre dans `weights.mjs`. |

## 4. Ce que seule une personne peut faire

- [ ] Choisir le modèle d'évaluation et le modèle de production (questions 1 et 2).
- [ ] Vérifier avec le compte Mistral : plan, limite de débit, modèles ouverts, et que `MISTRAL_API_KEY` marche encore.
- [ ] Mettre la clé dans un environnement GitHub réservé aux évaluations, avec approbation si on le souhaite (question 5).
- [ ] Relire les 150 demandes et leurs réponses admises : sont-elles celles de vraies personnes ?
- [ ] Lire un contexte complet (montré par 6.1b) avec la personne chargée de la protection des données.
- [ ] Obtenir les deux accords, protection des données et sécurité, avant `ASSISTANT_AGREEMENT=signed`.
- [ ] Donner la liste des portails ouverts d'essai, dans la configuration, jamais dans le dépôt.
- [ ] Remesurer le taux et les délais (2 s, 10 s) sur le fournisseur de production, depuis un poste type.
- [ ] Juger la qualité des phrases et des explications.
- [ ] Ouvrir l'interrupteur. Aucun agent ne le fait.

## 5. Risques

| Risque | Parade | Reste |
| --- | --- | --- |
| Le fournisseur refuse le schéma (`strict`, motifs, longueurs) : ses mots-clés permis ne sont pas publiés | Repli en JSON simple, même validation | Taux plus bas ; connu au premier essai de 6.7b seulement |
| Le modèle suit une consigne cachée dans un nom | Il ne peut proposer que des actions offertes ; l'aperçu nomme chaque bloc touché ; rien sans clic | Une personne peut accepter sans lire |
| Une phrase fausse, sans chiffre (« nette hausse ») | Mots de sens refusés hors d'un trou | La liste ne sera jamais complète |
| Le nom d'une couche ou d'un indicateur est lui-même sensible | Aucun : le contexte porte les noms du catalogue | À traiter dans la revue de protection des données |
| Prompt ajusté jusqu'à coller au jeu | Demandes écrites avant, par un autre agent ; réponses admises gelées ; cinq campagnes au plus | Un jeu de 150 cas reste petit : à 85 %, la marge est d'environ 6 points |
| Campagne et poste de développement partagent le débit | File à 1,1 s, « occupé » au-delà | Une campagne peut échouer ; elle le dit |
| Signatures prises aux phases 2, 3 et 4, pas encore fusionnées | « À vérifier » ; neuf tâches n'en ont pas besoin | 6.4b et 6.6b seront à relire |

## 6. Non couvert

- Relecture visuelle par le modèle, appels d'outils natifs : décisions déjà prises, hors de cette phase.
- Filtre d'une donnée du catalogue ; tri d'un graphique (questions 16 et 17).
- Conversation gardée après rechargement (question 15).
- Alternative de 9B : absente du catalogue actuel de Mistral. Ollama permet d'essayer un petit modèle, à la main.

## 7. À faire hors du plan

- Corriger la dépendance de 6.1 dans le plan directeur, et les prérequis de la phase.
- Corriger la décision qui nomme Mistral Small 3.2 comme modèle par défaut, une fois la question 1 tranchée.
- Dire à la phase 3, avant la fin de 3.0b, si une palette grise entre dans la version 3 (question 7).
- Dire à la phase 4 que sa palette Ctrl+K doit accepter une ligne « Demander à l'assistant » (4.3).
- Garder 6.0a et 6.2b après 3.5a : mêmes fichiers du service.

Sources lues le 24 décembre 2026 : <https://docs.mistral.ai/models/overview>, <https://docs.mistral.ai/models/mistral-small-3-2-25-06.md>, <https://docs.mistral.ai/models/mistral-small-4-0-26-03.md>, <https://docs.mistral.ai/inference/conversations/structured-output/custom.md>.
