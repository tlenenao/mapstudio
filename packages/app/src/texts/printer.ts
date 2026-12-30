import type { ExportWarning } from '@mapstudio/core';

/** What changed in a PDF for a printer. Apart from the export: the long jobs say it too. */
export const printerWarnings: Record<ExportWarning, string> = {
  'gradient-rasterized':
    'Un dégradé d’une carte est devenu une image : ses bords peuvent être moins nets une fois imprimés.',
  'transparency-shift':
    'Une carte ou une image a une transparence : ses couleurs peuvent un peu changer, et le noir placé dessous peut s’imprimer en plusieurs encres.',
  'hidden-content':
    'Une carte a des calques masqués ou du texte invisible. Ils sont dans le fichier : l’imprimeur peut les voir. Retirez-les de la carte avant d’envoyer le fichier, s’ils ne doivent pas sortir.',
};
