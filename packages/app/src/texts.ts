import type { BlockType, SlotId } from '@mapstudio/core';

const slots: Record<SlotId, string> = {
  banner: 'bandeau',
  hero: 'chiffre',
  main: 'principal',
  side: 'latéral',
  footer: 'pied',
};
const types: Record<BlockType, string> = {
  text: 'texte',
  kpi: 'chiffre clé',
  chart: 'graphique',
  map: 'carte',
  table: 'tableau',
  pictogram: 'pictogramme',
  image: 'image',
  shape: 'forme',
};
const size = ({ cols, rows }: { cols: number; rows: number }) =>
  `${cols} colonne${cols > 1 ? 's' : ''} sur ${rows} rangée${rows > 1 ? 's' : ''}`;

// Every text of the interface.
export const texts = {
  loading: 'Chargement…',
  library: { title: 'Bibliothèque' },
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
    refused: 'La modification n’a pas pu être enregistrée. Le texte précédent est rétabli.',
    cut: 'Le texte collé était trop long : la fin n’a pas été collée.',
    plain: 'Le texte collé avait trop de changements de mise en forme : une partie a été collée sans elle.',
    tooLarge: 'Le contenu copié est trop volumineux pour être collé.',
    notPasted: 'Le contenu copié n’a pas pu être collé.',
    limit: 'Limite atteinte : 100 paragraphes, et 200 changements de mise en forme par paragraphe.',
  },
  editor: {
    title: 'Éditeur',
    page: 'Page',
    blocks: 'Blocs de la page',
    types,
    notShown: 'La page n’a pas pu être affichée. Rechargez l’application.',
    failed: 'La page n’a pas pu être mise à jour. Vos modifications sont conservées.',
    tools: 'Outils de la page',
    undo: 'Annuler',
    redo: 'Rétablir',
    zoom: {
      out: 'Réduire',
      in: 'Agrandir',
      actual: 'Taille réelle',
      fit: 'Ajuster à la fenêtre',
    },
    // Labels of the history, shown as « Annuler : déplacer un bloc ».
    actions: { move: 'déplacer un bloc', resize: 'redimensionner un bloc', remove: 'supprimer un bloc' },
    announce: {
      block: (name: string) => `Bloc ${name}`,
      slot: (name: string, slot: SlotId, rank: number, count: number) =>
        `Bloc ${name}, emplacement ${slots[slot]}, ${rank} sur ${count}`,
      free: (name: string, x: string, y: string) =>
        `Bloc ${name}, à ${x} mm du bord gauche et ${y} mm du haut`,
      size: (name: string, span: { cols: number; rows: number }) => `Bloc ${name}, ${size(span)}`,
      removed: (name: string) => `Bloc ${name} supprimé`,
      deselected: 'Aucun bloc sélectionné',
      nothingToUndo: 'Rien à annuler',
      nothingToRedo: 'Rien à rétablir',
      undone: (label: string) => `Annulé : ${label}`,
      redone: (label: string) => `Rétabli : ${label}`,
      readOnly: 'Lecture seule : la page ne peut pas être modifiée',
    },
    reduced: (
      name: string,
      wanted: { cols: number; rows: number },
      obtained: { cols: number; rows: number },
    ) => `Bloc ${name} : place insuffisante, ${size(obtained)} au lieu de ${size(wanted)}.`,
    unplaced: (name: string, slot: SlotId) =>
      `Bloc ${name} : aucune place dans l’emplacement ${slots[slot]}, il n’est pas affiché.`,
    tooLong: (name: string) => `Bloc ${name} : le texte est trop long pour son cadre.`,
    others: (count: number) => `Et ${count} autre${count > 1 ? 's' : ''}.`,
  },
  callback: { title: 'Connexion en cours' },
  notFound: { title: 'Page introuvable', home: 'Revenir à la bibliothèque' },
} as const;
