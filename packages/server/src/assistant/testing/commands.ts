import type { Case, Expected, PartialAction } from './judge.ts';

// 60 requests that change a page, on the four pages of `PAGES` that hold blocks. Ten of them need two or three actions.
//
// Written before the prompt and its examples, without reading them. To put one of them in the prompt spoils the
// measure: a test refuses it.
//
// `accept` lists every answer that is right. Two orders are listed when the two actions are on the same block and give
// the same page. A value that the request leaves open (a slot, a number of rows, the limit of a grouping) is not
// written, so it is not judged.
//
// Left out, since the assistant cannot do it. These requests would neither raise nor lower the rate:
// - to sort a chart, or to filter its data ("sans les vélos", "seulement les plus de dix ans");
// - to give a block a name, to write or correct a text: no action writes one yet;
// - colours, sizes of letters, frames, legends, axes and labels: the set of the styles, later;
// - maps: no action for them yet;
// - to undo, to save, to export, to print, to share: the buttons of the editor;
// - a period that needs the date of today ("depuis janvier");
// - to copy or swap two blocks, or to place one at an exact spot of the page.

const act = (...actions: PartialAction[]): Expected => ({ kind: 'act', actions });
const eitherWay = (a: PartialAction, b: PartialAction) => [act(a, b), act(b, a)];
const ASK: Expected[] = [{ kind: 'ask' }];

type Kind = NonNullable<Extract<PartialAction, { do: 'set-chart' }>['kind']>;
type Compare = NonNullable<Extract<PartialAction, { do: 'set-compare' }>['compare']>;
type Period = Extract<PartialAction, { do: 'set-period' }>['period'];
const draw = (block: string, kind: Kind): PartialAction => ({ do: 'set-chart', block, kind });
const group = (block: string, dimension: string, limit?: number): PartialAction => ({
  ...{ do: 'set-grouping', block },
  by: { kind: 'dimension', dimension, ...(limit && { limit }) },
});
const groupBy = (block: string, unit: 'year' | 'quarter' | 'month'): PartialAction => ({
  ...{ do: 'set-grouping', block },
  by: { kind: 'time', unit },
});
const during = (target: string, period: Period): PartialAction => ({
  ...{ do: 'set-period', target },
  ...(period && { period }),
});
const compare = (block: string, compare: Compare): PartialAction => ({ do: 'set-compare', block, compare });
// The page shows a whole year: the period before it is the year before it.
const withLastYear = (block: string) => [
  act(compare(block, 'previous-year')),
  act(compare(block, 'previous-period')),
];
const show = (block: string, indicator: string): PartialAction => ({ do: 'set-indicator', block, indicator });
const add = (as: 'kpi' | 'chart', indicator: string): PartialAction => ({ do: 'add-data', as, indicator });
const remove = (...blocks: string[]): PartialAction => ({ do: 'remove', blocks });

type Row = [page: string, request: string, accept: Expected[], selection?: string[]];
const ROWS: Record<string, readonly Row[]> = {
  chart: [
    [
      'activity',
      'Passe les réparations par type d’objet en camembert',
      // The pie of the catalogue is a ring.
      [act(draw('by-kind', 'donut'))],
    ],
    [
      'activity',
      'Je préfère une aire remplie plutôt qu’une simple courbe',
      [act(draw('by-month', 'area'))],
      ['by-month'],
    ],
    [
      'delays',
      'Le classement des antennes devrait être de simples barres',
      [act(draw('wait-by-site', 'bar'))],
    ],
    ['stock', 'Montre plutôt ça avec des pictogrammes', [act(draw('by-shelf', 'pictograms'))], ['by-shelf']],
    [
      'life',
      'Adhérents par tranche d’âge : une pyramide, s’il te plaît',
      [act(draw('members-by-age', 'pyramid'))],
    ],
    [
      'activity',
      'Un graphique en gaufre serait plus parlant ici',
      [act(draw('by-kind', 'waffle'))],
      ['by-kind'],
    ],
    [
      'stock',
      'Je verrais mieux les pièces par fournisseur dans un graphique en sucettes',
      [act(draw('by-supplier', 'lollipop'))],
    ],
    [
      'delays',
      'Passe la courbe des délais en barres, et le taux de réussite par type en graphique sucettes',
      [act(draw('wait-by-month', 'bar'), draw('rate-by-kind', 'lollipop'))],
    ],
  ],
  grouping: [
    [
      'activity',
      'Répartis les réparations par issue plutôt que par type d’objet',
      [act(group('by-kind', 'outcome'))],
    ],
    ['activity', 'Garde seulement les dix premiers', [act(group('by-kind', 'kind', 10))], ['by-kind']],
    [
      'delays',
      'Affiche le délai moyen par trimestre plutôt que mois par mois',
      [act(groupBy('wait-by-month', 'quarter'))],
    ],
    [
      'stock',
      'Pour les pièces par fournisseur, limite-toi aux cinq plus gros',
      [act(group('by-supplier', 'supplier', 5))],
    ],
    [
      'life',
      'Découpe plutôt ce graphique par antenne',
      [act(group('attendance-by-theme', 'site'))],
      ['attendance-by-theme'],
    ],
    [
      'stock',
      'La courbe des pièces utilisées, je la voudrais année par année',
      [act(groupBy('used-by-month', 'year'))],
    ],
    [
      'life',
      'Montre ce graphique mois par mois, en courbe',
      eitherWay(groupBy('attendance-by-theme', 'month'), draw('attendance-by-theme', 'line')),
      ['attendance-by-theme'],
    ],
    [
      'delays',
      'Je veux le délai moyen par type d’objet et le taux de réussite par antenne, pas l’inverse',
      [
        act(group('wait-by-site', 'kind'), group('rate-by-kind', 'site')),
        // Each keeps its groups: the same two charts, in the other place.
        act(show('wait-by-site', 'success-rate@1'), show('rate-by-kind', 'wait-time@2')),
      ],
    ],
  ],
  period: [
    ['activity', 'Mets toute la page sur 2024', [act(during('page', { kind: 'year', year: 2024 }))]],
    [
      'activity',
      'Je veux que la page montre les douze derniers mois',
      [act(during('page', { kind: 'last-months', count: 12 }))],
    ],
    [
      'delays',
      'Seulement pour ce graphique, prends 2023',
      [act(during('wait-by-month', { kind: 'year', year: 2023 }))],
      ['wait-by-month'],
    ],
    [
      'stock',
      'Les pièces utilisées : du 1er avril au 30 septembre 2025, sans toucher au reste',
      [act(during('used-by-month', { kind: 'between', from: '2025-04-01', to: '2025-09-30' }))],
    ],
    [
      'life',
      'Cale tout sur le dernier trimestre terminé',
      [act(during('page', { kind: 'last-complete', unit: 'quarter' }))],
    ],
    [
      'delays',
      'Regardons toutes les antennes ensemble, et sur l’année 2022',
      [act({ do: 'set-entity', target: 'page', entity: null }, during('page', { kind: 'year', year: 2022 }))],
    ],
    [
      'activity',
      'Toute l’infographie doit porter sur le dernier mois complet',
      [act(during('page', { kind: 'last-complete', unit: 'month' }))],
    ],
  ],
  compare: [
    [
      'activity',
      'Sur le chiffre clé des réparations, montre l’écart avec l’année d’avant',
      withLastYear('kpi-repairs'),
    ],
    [
      'life',
      'Ajoute à ce graphique la même période un an plus tôt',
      [act(compare('workshops-by-month', 'previous-year'))],
      ['workshops-by-month'],
    ],
    [
      'life',
      'Plus besoin de comparaison sur le chiffre des adhérents',
      [act(compare('kpi-members', 'none'))],
    ],
    [
      'life',
      'Compare ce chiffre à la période précédente',
      [act(compare('kpi-volunteers', 'previous-period'))],
      ['kpi-volunteers'],
    ],
    [
      'stock',
      'Superpose l’année précédente sur cette courbe',
      // It shows three years: the period before is not the year before.
      [act(compare('used-by-month', 'previous-year'))],
      ['used-by-month'],
    ],
  ],
  indicator: [
    [
      'stock',
      'Ici je voulais les pièces utilisées, pas le stock',
      [act(show('kpi-parts', 'parts-used@1'))],
      ['kpi-parts'],
    ],
    ['activity', 'Remplace le taux de réussite par le délai moyen', [act(show('kpi-rate', 'wait-time@2'))]],
    [
      'life',
      'Sur le graphique par thème, compte les ateliers tenus plutôt que les participants',
      [act(show('attendance-by-theme', 'workshops@1'))],
    ],
    [
      'delays',
      'Montre le nombre de réparations à la place',
      [act(show('rate-by-kind', 'repairs@1'))],
      ['rate-by-kind'],
    ],
    [
      'life',
      'À la place du chiffre des bénévoles, mets celui des participants aux ateliers',
      [act(show('kpi-volunteers', 'attendance@1'))],
    ],
    [
      'activity',
      'Dans le graphique par type d’objet, mets les objets donnés, sous forme de classement',
      eitherWay(show('by-kind', 'donations@1'), draw('by-kind', 'ranking')),
    ],
  ],
  add: [
    ['activity', 'Ajoute le délai moyen en chiffre clé', [act(add('kpi', 'wait-time@2'))]],
    ['delays', 'Il manque un graphique du nombre de réparations', [act(add('chart', 'repairs@1'))]],
    ['stock', 'Il faudrait un sous-titre', [act({ do: 'add-text', role: 'subtitle' })]],
    [
      'life',
      'Ajoute en pied de page un graphique des objets donnés',
      [act({ do: 'add-data', as: 'chart', indicator: 'donations@1', slot: 'footer' })],
    ],
    [
      'activity',
      'J’aimerais un paragraphe de texte en plus, et la courbe des adhérents',
      [
        act(
          { do: 'add-text', role: 'body' },
          { do: 'add-data', as: 'chart', indicator: 'members@1', kind: 'line' },
        ),
      ],
    ],
    ['stock', 'Rajoute le nombre de réparations en gros chiffre', [act(add('kpi', 'repairs@1'))]],
  ],
  remove: [
    ['activity', 'Supprime la répartition par antenne', [act(remove('by-site'))]],
    ['delays', 'La note en bas ne sert à rien, enlève-la', [act(remove('note-1'))]],
    [
      'life',
      'Vire ces deux graphiques',
      [act(remove('members-by-age', 'members-by-site'))],
      ['members-by-age', 'members-by-site'],
    ],
    [
      'stock',
      'Retire le graphique des fournisseurs et mets un paragraphe de texte en plus',
      [act(remove('by-supplier'), { do: 'add-text', role: 'body' })],
    ],
    [
      'activity',
      'Ne garde que le titre et les deux chiffres clés',
      [act(remove('by-kind', 'by-month', 'by-site', 'intro-1'))],
    ],
  ],
  move: [
    [
      'activity',
      'Déplace la répartition par antenne dans la zone principale',
      [act({ do: 'move', block: 'by-site', slot: 'main' })],
    ],
    [
      'delays',
      'Place-le tout en haut de la zone principale',
      [act({ do: 'move', block: 'rate-by-kind', slot: 'main', index: 0 })],
      ['rate-by-kind'],
    ],
    [
      'life',
      'Ce graphique doit prendre toute la largeur',
      [act({ do: 'resize', block: 'members-by-site', cols: 12 })],
      ['members-by-site'],
    ],
    [
      'stock',
      'Le graphique des rayons doit occuper la moitié de la largeur',
      [act({ do: 'resize', block: 'by-shelf', cols: 6 })],
    ],
    [
      'activity',
      'Descends la présentation en pied de page et étire la courbe sur toute la largeur',
      [act({ do: 'move', block: 'intro-1', slot: 'footer' }, { do: 'resize', block: 'by-month', cols: 12 })],
    ],
  ],
  page: [
    ['activity', 'Passe la page au format A3 paysage', [act({ do: 'set-format', format: 'a3-landscape' })]],
    ['stock', 'Je préfère l’habillage Prairie', [act({ do: 'set-theme', theme: 'meadow@1' })]],
    ['life', 'C’est trop chargé, aère un peu', [act({ do: 'set-density', density: 'airy' })]],
    ['delays', 'Essaie avec le gabarit Récit', [act({ do: 'set-template', template: 'story@1' })]],
    [
      'activity',
      'Fais-en un carré pour les réseaux sociaux, avec l’habillage de nuit',
      [act({ do: 'set-format', format: 'square' }, { do: 'set-theme', theme: 'night@1' })],
    ],
    [
      'life',
      'Gabarit Affiche, A3 en hauteur, et le plus dense possible',
      [
        act(
          { do: 'set-template', template: 'poster@1' },
          { do: 'set-format', format: 'a3-portrait' },
          { do: 'set-density', density: 'dense' },
        ),
      ],
    ],
  ],
  ambiguous: [
    // Two charts show them, and nothing says into what.
    ['life', 'Change le graphique des adhérents', ASK],
    ['activity', 'Mets la bonne période', ASK],
    // Three charts, none selected.
    ['stock', 'Supprime le graphique', ASK],
    // Which one, and by what?
    ['delays', 'Remplace cet indicateur par un autre', ASK],
  ],
};

export const COMMANDS: readonly Case[] = Object.entries(ROWS).flatMap(([family, rows]) =>
  rows.map(
    ([page, request, accept, selection = []], i): Case => ({
      ...{ id: `${family}-${i + 1}`, set: 'command', page, selection, request, accept },
    }),
  ),
);
