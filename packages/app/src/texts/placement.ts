export const placementTexts = {
  title: 'Position sur la page',
  detach: 'Détacher de la grille',
  attach: 'Remettre dans la grille',
  inGrid: 'La grille place ce bloc. Détachez-le pour le poser où vous voulez.',
  readLast: 'Un lecteur d’écran lit ce bloc après ceux de la grille, même s’il s’agit du titre.',
  noPlace: 'Ce bloc n’est pas affiché : la page n’a pas de place pour lui.',
  x: 'Distance du bord gauche, en mm',
  y: 'Distance du haut, en mm',
  width: 'Largeur, en mm',
  height: 'Hauteur, en mm',
  rotation: 'Rotation, en degrés',
  mapStaysStraight: 'Une carte reste droite : tournée, son impression et son échelle seraient fausses.',
  order: 'Ordre des blocs détachés',
  stack: {
    front: 'Tout devant',
    forward: 'Avancer d’un rang',
    backward: 'Reculer d’un rang',
    back: 'Tout derrière',
  },
  turnRight: 'Tourner de 15° à droite',
  turnLeft: 'Tourner de 15° à gauche',
  // Labels of the history.
  actions: {
    detach: 'détacher un bloc',
    attach: 'remettre un bloc dans la grille',
    turn: 'tourner un bloc',
    stack: 'changer l’ordre des blocs',
  },
  announce: {
    detached: (name: string) => `Bloc ${name} détaché de la grille. Il sera lu après les blocs de la grille`,
    turned: (degrees: string, isOne: boolean) => `Rotation ${degrees} degré${isOne ? '' : 's'}`,
    size: (name: string, width: string, height: string) => `Bloc ${name}, ${width} sur ${height} mm`,
    rank: (name: string, rank: number, count: number) =>
      `Bloc ${name}, ${rank} sur ${count} à partir du fond`,
  },
};
