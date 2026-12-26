import type { StepId } from '../onboarding/steps.ts';

type Words = readonly [title: string, text: string];
export const tourTexts = {
  title: 'Visite guidée',
  count: (step: number) => `étape ${step} sur 5`,
  next: 'Suivant',
  quit: 'Quitter la visite',
  finish: 'Terminer',
  // Between two screens.
  waiting: 'La visite continue avec votre infographie : créez-en une, ou ouvrez-en une.',
  waitingReader:
    'Cette infographie se lit sans se modifier. La visite continue avec la vôtre : « Dupliquer » en fait une copie.',
  steps: {
    create: [
      'Créer',
      '« Nouvelle infographie » part d’un sujet et de vos données. Trois questions suffisent.',
    ],
    variant: [
      'Choisir un point de départ',
      'Ces pages montrent les mêmes données, chacune à sa façon. Prenez la plus parlante : tout reste modifiable.',
    ],
    block: [
      'Retoucher un bloc',
      'Cliquez sur un bloc de la page : ses réglages s’affichent. Un double-clic ouvre un texte pour l’écrire.',
    ],
    undo: [
      'Annuler',
      'Essayez sans crainte : ce bouton annule votre dernier changement. Son voisin le rétablit.',
    ],
    export: [
      'Exporter',
      '« Exporter… » fait un fichier à imprimer ou à partager. Les défauts de la page sont signalés avant.',
    ],
  } satisfies Record<StepId, Words>,
};

/** Two sentences at most for each. By `data-tour`, in the page. */
const topics = {
  create: [
    'Bibliothèque',
    '« Nouvelle infographie » part d’un sujet, « Page vide » d’une page blanche. Cliquez sur un titre pour rouvrir une infographie.',
  ],
  way: [
    'Nouvelle infographie',
    'Choisissez un sujet, un lieu, une période et un support, puis un point de départ. Les étapes en haut permettent de revenir en arrière.',
  ],
  block: [
    'Page',
    'Un clic choisit un bloc, les flèches le déplacent et Suppr le supprime. Ctrl+0 ajuste la page à la fenêtre, Échap désélectionne le bloc.',
  ],
  many: [
    'Plusieurs blocs',
    'Pour en choisir plusieurs, tirez un cadre autour, ou cliquez sur chacun en tenant Maj. Au clavier, appuyez sur Espace en tenant Maj, sur chaque bloc.',
  ],
  undo: ['Annuler et rétablir', 'Ctrl+Z annule le dernier changement, Ctrl+Maj+Z le rétablit.'],
  export: [
    'Exporter',
    'Choisissez le fichier selon son usage : PDF pour imprimer, PNG pour une image. Les défauts de la page sont signalés avant.',
  ],
  page: [
    'Réglages généraux',
    'Ils valent pour toute la page : gabarit, format, densité et habillage. Choisissez un bloc pour voir ses propres réglages.',
  ],
  question: [
    'Choix d’un graphique',
    'Partez de la question à laquelle le graphique doit répondre. Sa forme pourra changer ensuite.',
  ],
  'web-map': ['Choix d’une carte', 'Choisissez une carte web de votre Portal. Elle est lue avec vos droits.'],
  'new-qr': [
    'Nouveau QR code',
    'Écrivez l’adresse à ouvrir. Vérifiez-la avec un téléphone avant d’imprimer.',
  ],
  text: [
    'Texte',
    'Un double-clic sur le bloc l’ouvre pour l’écrire. Un texte automatique suit les données tant que vous ne le changez pas.',
  ],
  placement: [
    'Position sur la page',
    'Un bloc détaché de la grille se pose, s’agrandit et tourne avec ses poignées, sans gêner les autres. Ctrl+] l’avance d’un rang, Ctrl+[ le recule, Ctrl+Alt+Maj+→ le tourne de 15°.',
  ],
  kpi: [
    'Chiffre clé',
    'Il montre un seul indicateur, pour un lieu et une période. Gardez-le pour ce qu’il faut retenir en premier.',
  ],
  chart: [
    'Graphique',
    'Choisissez l’indicateur, puis la forme qui répond à votre question. Une forme qui ne convient pas dit pourquoi.',
  ],
  table: [
    'Tableau',
    'Il donne les valeurs exactes, ligne par ligne. Pour montrer une tendance, préférez un graphique.',
  ],
  map: [
    'Carte',
    'Elle vient d’une carte web de votre Portal, avec ses couches. Vos réglages ne changent que cette page, pas la carte d’origine.',
  ],
  pictogram: [
    'Pictogramme',
    'Il aide à reconnaître un sujet d’un coup d’œil. Décrivez-le s’il apporte une information.',
  ],
  image: [
    'Image',
    'Vérifiez que vous avez le droit de la publier. Sa description sert à qui ne la voit pas.',
  ],
  shape: ['Forme', 'Elle met en valeur ou sépare des blocs. Elle ne doit pas cacher de données.'],
  qr: [
    'QR code',
    'Il ouvre une adresse depuis une page imprimée. Vérifiez-la avec un téléphone avant de diffuser.',
  ],
  assistant: [
    'Assistant',
    'Décrivez le changement voulu avec vos mots. Rien ne change sur la page sans votre accord.',
  ],
  reader: [
    'Lecture seule',
    'Vous pouvez lire et exporter cette infographie, sans la modifier. « Dupliquer » en fait une copie à vous, que vous pourrez changer.',
  ],
} satisfies Record<string, Words>;
export type Topic = keyof typeof topics;
export const helpTexts = {
  title: 'Aide',
  topics: topics as Record<Topic, Words>,
  nothing: 'Rien à expliquer sur cet écran pour l’instant.',
  start: 'Découvrir en une minute',
  close: 'Fermer',
};
