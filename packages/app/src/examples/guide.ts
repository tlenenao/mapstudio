// The guide of the application is an infographic: it can be opened, changed and exported like the others.
// No picture of the screen: they grow old. `guide.test.ts` holds each shortcut and each name of a button to the application.
type Step = [icon: string, drawn: string, title: string, how: string];
type Part = { title: string; about: string; steps: Step[]; aside: [title: string, ...lines: string[]] };

export const PARTS: readonly Part[] = [
  {
    title: 'Guide de MapStudio',
    about: 'D’abord, créer une infographie',
    steps: [
      [
        ...(['plus', 'Un signe plus', 'Commencez'] as const),
        'Dans la bibliothèque, l’écran d’accueil, appuyez sur « Nouvelle infographie ». Vous composez une page avec des blocs (textes, chiffres, graphiques, cartes). Leurs données et leurs cartes viennent du Portal, le site où votre organisation les range.',
      ],
      [
        ...(['lightbulb', 'Une ampoule', 'Choisissez un sujet'] as const),
        'Un sujet rassemble des chiffres qui vont ensemble. Un clic sur son nom suffit.',
      ],
      [
        ...(['map-pin', 'Un repère de lieu', 'Dites où et quand'] as const),
        'Le lieu et la période sont déjà remplis. Changez-les si besoin, puis appuyez sur « Suivant ».',
      ],
      [
        ...(['file-text', 'Une feuille', 'Choisissez le support'] as const),
        'Une feuille à imprimer, une image ou une diapositive : cliquez sur le format voulu.',
      ],
      [
        ...(['circle-check', 'Une coche', 'Choisissez un point de départ'] as const),
        'Comparez les pages proposées, puis appuyez sur « Choisir ». L’infographie s’ouvre, prête à être retouchée.',
      ],
    ],
    aside: [
      'Partir de rien',
      'Dans la bibliothèque, « Page vide » ouvre une page blanche dans le format choisi à côté.',
    ],
  },
  {
    title: 'Retoucher la page',
    about: 'Tout se change, et tout se défait',
    steps: [
      [
        ...(['search', 'Une loupe', 'Sélectionnez un bloc'] as const),
        'Cliquez dessus : ses réglages s’affichent à côté de la page. Échap le désélectionne.',
      ],
      [
        ...(['pencil', 'Un crayon', 'Corrigez un texte'] as const),
        'Double-cliquez sur le texte, écrivez, puis cliquez ailleurs.',
      ],
      [
        ...(['arrow-left-right', 'Deux flèches', 'Déplacez un bloc'] as const),
        'Faites-le glisser, ou utilisez les flèches du clavier. Avec Ctrl, les flèches changent sa taille.',
      ],
      [
        ...(['blocks', 'Des blocs', 'Ajoutez ou retirez'] as const),
        'Sous « Insérer », choisissez par exemple « Texte ». Pour un « Graphique », choisissez aussi ce qu’il montre. Suppr retire le bloc sélectionné.',
      ],
      [
        ...(['rotate-ccw-clock', 'Un retour en arrière', 'Revenez en arrière'] as const),
        'Ctrl+Z annule la dernière action, Ctrl+Maj+Z la rétablit.',
      ],
    ],
    aside: [
      'Changer toute la page',
      'Quand aucun bloc n’est sélectionné, choisissez le « Gabarit », le « Format » ou l’« Habillage ». Ctrl+0 montre la page entière.',
      '« Ajouter une page » : une infographie a quatre pages au plus.',
    ],
  },
  {
    title: 'Ajouter une carte',
    about: 'Depuis les cartes de votre Portal',
    steps: [
      [
        ...(['map', 'Une carte', 'Insérez la carte'] as const),
        'Sous « Insérer », appuyez sur « Carte ». Cherchez une carte par un mot, ou prenez « Carte vierge ».',
      ],
      [
        ...(['compass', 'Une boussole', 'Cadrez-la'] as const),
        'Sélectionnez-la et appuyez sur « Déplacer la carte ». Faites-la glisser, puis appuyez sur « Finir le déplacement ».',
      ],
      [
        ...(['layers', 'Des couches', 'Choisissez les couches'] as const),
        'Sous « Couches », l’œil montre ou cache une couche. Cochez « Modifier la liste des couches » pour en ajouter.',
      ],
      [
        ...(['palette', 'Une palette', 'Donnez-lui un style'] as const),
        'Prenez un « Champ à montrer », puis une des « Suggestions » : elles suivent les couleurs de la page.',
      ],
      [
        ...(['eye', 'Un œil', 'Décrivez-la'] as const),
        'Écrivez un « Texte alternatif » : il dit ce que montre la carte aux personnes qui ne la voient pas.',
      ],
    ],
    aside: [
      'Bon à savoir',
      'Une page porte quatre cartes au plus. Votre carte du Portal ne change pas : vos réglages restent dans l’infographie.',
    ],
  },
  {
    title: 'Exporter',
    about: 'Un fichier à imprimer, à envoyer ou à publier',
    steps: [
      [
        ...(['eye', 'Un œil', 'Regardez avant'] as const),
        '« Aperçu… » montre la page comme elle sera imprimée, cartes comprises.',
      ],
      [
        ...(['file-text', 'Une feuille', 'Choisissez le fichier'] as const),
        'Appuyez sur « Exporter… ». Un PDF contient toutes les pages. Un PNG ou un SVG contient la page affichée.',
      ],
      [
        ...(['clipboard-check', 'Une liste cochée', 'Corrigez si besoin'] as const),
        'Sous « À corriger avant l’export », « Sélectionner » mène au bloc à revoir.',
      ],
      [
        ...(['arrow-down', 'Une flèche vers le bas', 'Lancez l’export'] as const),
        'Appuyez sur « Exporter ». Vos modifications sont enregistrées, puis le fichier se télécharge.',
      ],
      [
        ...(['users', 'Un groupe de personnes', 'Partagez'] as const),
        'Dans la bibliothèque, « Partager » donne l’infographie à lire à un groupe du Portal.',
      ],
    ],
    aside: [
      'Pour tous les lecteurs',
      'Le PDF accessible convient aux lecteurs d’écran. Pour un imprimeur, choisissez le PDF en quatre encres.',
    ],
  },
];

const slot = (slot: string, order: number, cols: number, rows: number) => ({
  ...{ mode: 'grid', slot, order },
  span: { cols, rows },
});
const text = (id: string, role: string, placement: unknown, ...lines: [kind: string, words: string][]) => ({
  ...{ id, mode: 'locked', placement, alt: null, type: 'text', role },
  text: lines.map(([kind, words]) => ({ kind, align: 'left', runs: [{ text: words }] })),
});

export const guide = (): unknown => ({
  schemaVersion: 4,
  title: { mode: 'auto', text: PARTS[0]?.title },
  parameters: {
    ...{ theme: 'institutional@1', format: 'a4-portrait', subject: null, entity: null },
    period: { kind: 'year', year: 2025 },
  },
  mentions: { licence: 'default', note: null },
  // Without a limit on the number of blocks: these small steps are more than the other templates advise.
  template: { ref: 'grid@2', density: 'auto' },
  tables: [],
  pages: PARTS.map(({ title, about, steps, aside: [heading, ...lines] }, page) => {
    const id = (name: string) => `${name}-${page + 1}`;
    return {
      id: id('page'),
      blocks: [
        text(id('title'), 'title', slot('banner', 0, 12, 1), ['body', title]),
        text(id('subtitle'), 'subtitle', slot('banner', 1, 12, 1), ['body', about]),
        ...steps.flatMap(([icon, alt, name, how], i) => [
          {
            ...{ id: id(`icon-${i + 1}`), mode: 'locked', placement: slot('main', 2 * i, 2, 2), alt },
            ...{ type: 'pictogram', icon, tint: 'primary' },
          },
          text(
            id(`step-${i + 1}`),
            ...(['body', slot('main', 2 * i + 1, 10, 2)] as const),
            ...([
              ['heading', `${i + 1}. ${name}`],
              ['body', how],
            ] as [string, string][]),
          ),
        ]),
        text(
          id('aside'),
          ...(['body', slot('main', 10, page === 0 ? 6 : 12, 3)] as const),
          ...([['heading', heading], ...lines.map((line) => ['body', line])] as [string, string][]),
        ),
        // Written by the application, from the titles of the pages.
        ...(page === 0
          ? [
              {
                ...text('summary', 'summary', slot('main', 11, 6, 3), ['heading', 'Dans ce document']),
                mode: 'auto',
              },
            ]
          : []),
      ],
    };
  }),
  refresh: { every: null },
  export: { formats: ['pdf'], profile: 'standard', bleed: 3 },
});
