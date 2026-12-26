import { sentence } from '../texts.ts';

/** Of the export, before its window is asked for: the only ones in the first files of a page. */
export const exportEntryTexts = {
  openBlock: 'Exporter ce bloc en SVG',
  open: 'Exporter…',
  preview: 'Aperçu…',
  notLoaded: 'La fenêtre d’export n’a pas pu être chargée. Vérifiez votre connexion, puis réessayez.',
  lost: 'La fenêtre d’export s’est fermée, car l’infographie vient d’être rouverte. Si le fichier n’est pas arrivé, exportez de nouveau.',
  onPage: (page: number, problem: string) => `Page ${page}. ${sentence(problem)}`,
};
