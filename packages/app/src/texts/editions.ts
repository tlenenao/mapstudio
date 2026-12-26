import { megabytes } from './print.ts';

const outputs = {
  pdf: 'PDF',
  'pdf-accessible': 'PDF accessible',
  'pdf-printer': 'PDF pour un imprimeur',
  png: 'PNG',
  svg: 'SVG',
} as const;
type Output = keyof typeof outputs;

export const editionsTexts = {
  title: 'Éditions',
  help: 'Une édition garde les pages et leurs chiffres tels qu’ils étaient ce jour-là. Elle ne change plus.',
  freeze: 'Figer une édition',
  start: 'Figer',
  name: 'Nom de l’édition',
  noName: 'Donnez un nom à l’édition, de 120 caractères au plus.',
  seen: 'Les personnes avec qui vous partagez verront ces chiffres, même si la couche leur montre moins de lignes.',
  running: 'L’édition est en cours de création. Ne fermez pas cette page.',
  frozen: (name: string, hasFile: boolean) =>
    `L’édition « ${name} » est figée. ${
      hasFile ? 'Son PDF est téléchargé.' : 'Son PDF est gardé avec elle, mais n’a pas été téléchargé.'
    } Pour la revoir, choisissez « Éditions » dans le menu « Actions ».`,
  known: (name: string, hasFile: boolean) =>
    `L’édition « ${name} » avait déjà été faite avec ces mêmes chiffres : aucune autre n’est ajoutée. ${
      hasFile ? 'Son PDF est téléchargé.' : 'Son PDF est gardé avec elle, mais n’a pas été téléchargé.'
    }`,
  unsure:
    'MapStudio n’a pas confirmé l’édition : elle existe peut-être déjà. Réessayez : elle ne sera pas faite deux fois.',
  storage: 'Vous n’avez plus de place pour une nouvelle édition. Prévenez la personne qui gère MapStudio.',
  list: 'Éditions figées',
  empty: 'Aucune édition pour l’instant.',
  by: (author: string, at: string) => `par ${author}, ${at}`,
  view: 'Voir',
  viewOne: (name: string, at: string) => `Voir l’édition « ${name} », ${at}`,
  file: (output: Output, size: number) => `${outputs[output]} (${megabytes(size)})`,
  fileOne: (output: Output, size: number, name: string, at: string) =>
    `${outputs[output]} (${megabytes(size)}) : télécharger, édition « ${name} », ${at}`,
  otherFormats: 'Produire un autre format',
  make: (output: Output) => `Produire en ${outputs[output]}`,
  making: 'Fabrication du fichier. Ne fermez pas cette fenêtre.',
  made: (output: Output) =>
    `Le fichier ${outputs[output]} est gardé avec l’édition, et son téléchargement a commencé.`,
  downloaded: (file: string) => `Le téléchargement de « ${file} » a commencé.`,
  onePage: 'Le PNG et le SVG ne contiennent qu’une page : cette édition en a plusieurs.',
  shown: (name: string) => `Édition « ${name} », telle qu’elle a été figée.`,
  noPages: 'Les pages de cette édition n’ont pas été gardées : ouvrez son PDF.',
  back: 'Revenir à la liste',
  close: 'Fermer',
  retry: 'Réessayer',
  working: 'En cours…',
  closed: {
    refused:
      'Vous ne pouvez pas ouvrir cette édition : elle montre une carte, une donnée protégée ou une couche que vous ne pouvez pas lire. Demandez son PDF à la personne à qui appartient l’infographie.',
    unknown:
      'MapStudio n’a pas pu vérifier si vous avez accès aux données de cette édition. Réessayez dans un instant.',
  },
  failed: {
    list: (cause: string) => `Les éditions n’ont pas pu être lues : ${cause}.`,
    view: (cause: string) => `L’édition n’a pas pu être ouverte : ${cause}.`,
    file: (cause: string) => `Le fichier n’a pas pu être téléchargé : ${cause}.`,
  },
} as const;
