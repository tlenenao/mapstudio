const blocks = (count: number) => `${count} blocs`;

/** Of several blocks at once, and of what is copied. */
export const selectionTexts = {
  selectAll: 'Sélectionner tous les blocs',
  together: 'Ensemble, les blocs se déplacent et se suppriment. Pour les régler, sélectionnez-en un seul.',
  notAligned: 'Pour les aligner, sélectionnez au moins deux blocs détachés de la grille.',
  align: 'Aligner les blocs détachés',
  edges: {
    left: 'À gauche',
    centre: 'Au centre',
    right: 'À droite',
    top: 'En haut',
    middle: 'Au milieu',
    bottom: 'En bas',
  },
  distribute: 'Répartir les blocs détachés',
  axes: { x: 'En largeur', y: 'En hauteur' },
  duplicate: 'Dupliquer',
  copy: 'Copier',
  paste: 'Coller',
  group: 'Grouper les blocs',
  ungroup: 'Dissocier les blocs',
  remove: 'Supprimer les blocs',
  deselect: 'Désélectionner les blocs',
  copyStyle: 'Copier le style du bloc',
  applyStyle: 'Appliquer le style copié',
  // Labels of the history.
  actions: {
    align: 'aligner des blocs',
    distribute: 'répartir des blocs',
    group: 'grouper des blocs',
    ungroup: 'dissocier des blocs',
    duplicate: 'dupliquer des blocs',
    paste: 'coller des blocs',
    applyStyle: 'appliquer un style',
  },
  announce: {
    groupSelected: (count: number) => `Groupe de ${blocks(count)} sélectionné`,
    selected: (count: number) => `${blocks(count)} sélectionnés`,
    removed: (count: number) => (count > 1 ? `${blocks(count)} supprimés` : 'Bloc supprimé'),
    moved: (count: number, left: number) =>
      [
        count > 1 ? `${blocks(count)} déplacés` : '1 bloc déplacé',
        ...(left > 0
          ? [
              left > 1
                ? `${blocks(left)} de la grille restent à leur place`
                : '1 bloc de la grille reste à sa place',
            ]
          : []),
      ].join('. '),
    noneFree: 'Les blocs de la grille se déplacent un par un. Pour les déplacer ensemble, détachez-les.',
    aligned: (count: number) => `${blocks(count)} alignés`,
    distributed: (count: number) => `${blocks(count)} répartis`,
    grouped: (count: number) => `${blocks(count)} groupés`,
    ungrouped: 'Blocs dissociés',
    notGrouped: 'Pour grouper, sélectionnez au moins deux blocs qui ne sont pas déjà ensemble.',
    noGroup: 'Ces blocs ne sont pas groupés.',
    copied: (count: number) => (count > 1 ? `${blocks(count)} copiés` : 'Bloc copié'),
    notCopied: 'Le sommaire ne se copie pas : un document n’en a qu’un.',
    tooLarge: 'Ces blocs sont trop lourds pour être copiés ensemble. Rien n’a été copié ni supprimé.',
    unreadable: 'Ce que vous avez copié ne peut pas être collé ici.',
    shortened: 'Texte raccourci : un bloc garde les 100 premières lignes, de 5 000 caractères au plus',
    kept: (block: string) => `${block} gardé. Allez à un autre bloc avec Tab, puis appuyez sur Maj+Espace`,
    notIncluded: 'Ce bloc ne fait pas partie de la sélection. Maj+Espace l’y ajoute, Échap la vide.',
    notReachable: 'Le navigateur a refusé la copie. Appuyez sur Ctrl+C.',
    notRead: 'Le navigateur a refusé la lecture. Appuyez sur Ctrl+V.',
    pasted: (count: number) => (count > 1 ? `${blocks(count)} collés` : 'Bloc collé'),
    duplicated: (count: number) => (count > 1 ? `${blocks(count)} dupliqués` : 'Bloc dupliqué'),
    lostImages: (count: number) =>
      count > 1
        ? `${count} images n’ont pas pu être reprises : choisissez-les de nouveau`
        : 'Une image n’a pas pu être reprise : choisissez-la de nouveau',
    full: 'Rien n’a été ajouté : une page a 200 blocs au plus.',
    fullOfTables: 'Rien n’a été ajouté : une infographie a 10 tableaux saisis au plus.',
    otherVersion:
      'Ces blocs viennent d’une autre version de MapStudio. Rechargez la page, puis copiez-les de nouveau.',
    styleCopied: 'Style copié',
    styleApplied: 'Style appliqué',
    noStyle: 'Rien à reprendre pour ce type de bloc.',
  },
};
