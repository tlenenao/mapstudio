/** Of the choice of the version to keep: on demand, with its dialog. */
export const choiceTexts = {
  cancel: 'Annuler',
  takeOverWithout: 'Reprendre ici sans elles',
  copy: 'Garder ma version dans une copie',
  revert: 'Reprendre la version enregistrée',
  copying: 'Copie en cours…',
  chooseTitle: 'Quelle version garder ?',
  keepTitle: 'Garder votre version ?',
  copyMeans:
    'La copie contient tout ce que vous voyez, sauf une carte que MapStudio refuse. La version enregistrée ne change pas.',
  styleRefused:
    'Une carte est refusée : une de ses couches est montrée d’une façon que son gestionnaire ne permet pas, ou MapStudio n’a pas pu la vérifier. Annulez pour changer son style ou ses étiquettes, ou retirer la couche : l’enregistrement reprendra. Si la carte est trop grande, retirez-en des couches dans le Portal. Vous pouvez aussi reprendre la version enregistrée.',
  onlyCopy:
    'Cette infographie a été supprimée ailleurs : votre version est la seule qui reste. La copie contient tout ce que vous voyez, sauf une carte que MapStudio refuse.',
  reading: 'Lecture de la version enregistrée…',
  notReverted: (cause: string) =>
    `La version enregistrée n’a pas pu être lue : ${cause}. Votre version reste ici.`,
  revertMeans: (count: number) =>
    count > 1
      ? `Reprendre la version enregistrée abandonne vos ${count} dernières modifications.`
      : 'Reprendre la version enregistrée abandonne votre dernière modification.',
  takeOverTitle: 'Garder vos dernières modifications ?',
  takeOverText: (count: number) =>
    count > 1
      ? `${count} modifications de cet onglet ne sont écrites nulle part. Reprendre ici les abandonne, sauf dans une copie.`
      : 'Une modification de cet onglet n’est écrite nulle part. Reprendre ici l’abandonne, sauf dans une copie.',
  notCopied: (cause: string) => `La copie n’a pas été créée : ${cause}. Rien n’est perdu.`,
  perhapsCopied:
    'MapStudio n’a pas confirmé la copie : elle existe peut-être déjà. Regardez dans la bibliothèque avant de recommencer. Votre version reste ici.',
};
