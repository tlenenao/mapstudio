# ADR-68 · Coupures de ligne sans navigateur ouvert (amende ADR-32 et ADR-60)

- **Statut** : acceptée, issue du spike S4 ; amende [ADR-32](0032-frozen-line-breaks.md) et [ADR-60](0060-delegated-token-jobs.md).
- **Contexte** : ADR-32 confie les coupures au navigateur et écarte le calcul par le serveur. ADR-60 produit le document calculé alors que l'auteur a pu fermer son navigateur, sans dire qui coupe les textes dont les données ont changé. Le spike S4 montre que le Chromium du conteneur peut le faire : avec le figement étendu d'ADR-32 et `geometricPrecision`, dans l'image de base du rendu seulement, son PDF donne des lignes identiques et 0,25 mm d'écart au plus ; 0,48 mm en rouvrant le document dans Edge et Chrome, pour un seuil de 0,5 mm.
- **Décision** :
  - Dès qu'un navigateur est ouvert (édition ou consultation), il calcule les coupures des textes changés, hors travail délégué.
  - Dans un travail délégué, une page du Chromium de rendu calcule les coupures et la mise en page, avec le code, les fichiers de police et les réglages de l'éditeur.
  - Seuls les textes dont le contenu, le style ou la largeur a changé sont recalculés. Les autres gardent leurs coupures.
  - Celui qui calcule fige le résultat dans le document calculé. L'écran et les exports suivants l'affichent sans le recalculer.
  - Le module de génération lit les données et compose les textes, puis remet à cette page le document à mettre en page : textes composés, styles et cadres, jamais de jeton ni de ligne de données. La page lui rend les lignes et la grille figées. Le module imprime alors les cartes aux dimensions définitives des cadres, puis demande l'export.
- **Conséquences** :
  - Le service de rendu a un second rôle : composer, en plus d'imprimer.
  - Hauteur des blocs et grille se calculent dans la même page que les lignes, car le nombre de lignes peut changer.
  - Un caractère absent des polices est signalé dans le compte rendu du travail.
  - Sans `geometricPrecision` ni désactivation du hinting, la moitié des paragraphes se coupent autrement que dans Edge (779 sur 1 536) : un test protège ces réglages.
- **Non vérifié** : le temps de calcul et le parcours complet d'un travail délégué ; les listes, qui donnent les 0,48 mm, tout près du seuil, sans doute à cause de leur puce ; les points ouverts d'ADR-32.
- **Écartées** : Edge comme seule référence, absent dans ce cas et variable selon le zoom ; le conteneur comme seule référence, qui imposerait un aller-retour au serveur pendant l'édition ; recalculer à chaque affichage, ce qui déplacerait des textes inchangés.
