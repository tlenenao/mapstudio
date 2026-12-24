// Every text of the interface.
export const texts = {
  loading: 'Chargement…',
  library: { title: 'Bibliothèque' },
  editor: { title: 'Éditeur' },
  textEditor: {
    region: 'Édition du texte',
    text: 'Texte',
    tools: 'Mise en forme du texte',
    bold: 'Gras',
    italic: 'Italique',
    superscript: 'Exposant',
    subscript: 'Indice',
    heading: 'Intertitre',
    bullets: 'Liste à puces',
    align: {
      left: 'Aligner à gauche',
      center: 'Centrer',
      right: 'Aligner à droite',
      justify: 'Justifier',
    },
  },
  callback: { title: 'Connexion en cours' },
  notFound: { title: 'Page introuvable', home: 'Revenir à la bibliothèque' },
} as const;
