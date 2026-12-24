# ADR-68 · Coupures de ligne sans navigateur ouvert (amende ADR-32 et ADR-60)

- **Statut** : acceptée, issue du spike S4 ; amende [ADR-32](0032-frozen-line-breaks.md) et [ADR-60](0060-delegated-token-jobs.md).
- **Contexte** : ADR-32 confie les coupures au navigateur et écarte le calcul par le serveur. ADR-60 produit le document calculé alors que l'auteur a pu fermer son navigateur, sans dire qui coupe les textes dont les données ont changé. Le spike S4 montre que le Chromium du conteneur peut le faire : dans son PDF, lignes identiques et 0,25 mm d'écart au plus ; 0,48 mm en rouvrant le document dans Edge et Chrome, pour un seuil de 0,5 mm.
- **Décision** :
  - Pendant l'édition, rien ne change : le navigateur calcule les coupures.
  - Dans un travail délégué, une page du Chromium de rendu calcule les coupures et la mise en page, avec le code, les fichiers de police et les réglages de l'éditeur.
  - Seuls les textes dont le contenu, le style ou la largeur a changé sont recalculés. Les autres gardent leurs coupures.
  - Celui qui calcule fige le résultat dans le document calculé. L'écran et les exports suivants l'affichent sans le recalculer.
  - Cette page reçoit du module de génération des textes déjà composés, jamais de jeton ni de ligne de données.
- **Conséquences** :
  - Le service de rendu a un second rôle : composer, en plus d'imprimer.
  - Hauteur des blocs et grille se calculent dans la même page que les lignes, car le nombre de lignes peut changer.
  - Sans `geometricPrecision` ni désactivation du hinting, la moitié des paragraphes se coupent autrement que dans Edge (779 sur 1 536) : un test protège ces réglages.
- **Non vérifié** : le temps de calcul et le parcours complet d'un travail délégué ; les listes, qui donnent les 0,48 mm, tout près du seuil, sans doute à cause de leur puce ; les points ouverts d'ADR-32.
- **Écartées** : Edge comme seule référence, absent dans ce cas et variable selon le zoom ; le conteneur comme seule référence, qui imposerait un aller-retour au serveur pendant l'édition ; recalculer à chaque affichage, ce qui déplacerait des textes inchangés.
