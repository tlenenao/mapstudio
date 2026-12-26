import type { Case, Expected, PartialAction } from './judge.ts';

// 40 requests that change the layers of a map, on the page `map`. Its layers, in `MAP_LAYERS`: l1 the workshops, points
// by their visitors; l2 the rounds, lines by their trips; l3 the zones, by their rate; l4 the districts, by their
// repairs for their area.
//
// Written without reading the prompt nor its examples. To put one of them in the prompt spoils the measure: a test
// refuses it.
//
// Each request names its layer: there are four of them. Several answers are listed when they give the same style.
//
// Left out, since the assistant cannot do it: limits by hand, the sizes of the symbols, the legend, the extent, the
// scale bar, a style of the library (the page has none).

const act = (...actions: PartialAction[]): Expected => ({ kind: 'act', actions });
const eitherWay = (a: PartialAction, b: PartialAction) => [act(a, b), act(b, a)];
const ASK: Expected[] = [{ kind: 'ask' }];

type Layer = 'l1' | 'l2' | 'l3' | 'l4';
type Change = NonNullable<Extract<PartialAction, { do: 'set-style' }>['change']>;
type Test = NonNullable<Extract<PartialAction, { do: 'filter-layer' }>['test']>;
const on = (layer: Layer) => ({ block: 'map-1', layer });
const set = (layer: Layer, change: Change): PartialAction => ({ do: 'set-style', ...on(layer), change });
const keep = (layer: Layer, field: string, test: Test): PartialAction => ({
  ...{ do: 'filter-layer', ...on(layer), field },
  test,
});
const label = (layer: Layer, field: string | null): PartialAction => ({
  ...{ do: 'set-labels', ...on(layer) },
  field,
});
const basemap = (
  source: 'default' | 'web-map' | 'none' | null,
  grey: boolean | null = null,
): PartialAction => ({
  ...{ do: 'set-basemap', block: 'map-1' },
  ...{ source, grey },
});
const GREY: PartialAction = { do: 'print-in-grey', block: 'map-1' };

type Row = [request: string, accept: readonly Expected[]];
const FAMILIES: Readonly<Record<string, readonly Row[]>> = {
  classes: [
    ['Découpe les zones de collecte en 4 classes', [act(set('l3', { set: 'classes', to: 4 }))]],
    ['Je voudrais seulement trois classes sur les quartiers', [act(set('l4', { set: 'classes', to: 3 }))]],
    [
      'Mets autant de zones de collecte dans chaque classe',
      [act(set('l3', { set: 'method', to: 'quantile' }))],
    ],
    ['Des intervalles égaux pour les quartiers', [act(set('l4', { set: 'method', to: 'equal-interval' }))]],
    [
      'Classe les quartiers selon les seuils naturels',
      [act(set('l4', { set: 'method', to: 'natural-breaks' }))],
    ],
    [
      'Classe les zones de collecte selon l’écart à la moyenne',
      [act(set('l3', { set: 'method', to: 'standard-deviation' }))],
    ],
    [
      'Les zones de collecte en trois classes d’effectifs égaux',
      eitherWay(set('l3', { set: 'classes', to: 3 }), set('l3', { set: 'method', to: 'quantile' })),
    ],
    ['Colore les zones de collecte selon le délai moyen', [act(set('l3', { set: 'field', to: 'wait' }))]],
  ],
  type: [
    ['Tous les ateliers avec le même point', [act(set('l1', { set: 'type', to: 'single' }))]],
    ['Fais des ateliers une carte de chaleur', [act(set('l1', { set: 'type', to: 'heatmap' }))]],
    [
      'Une couleur différente pour chaque type d’atelier',
      [
        act(set('l1', { set: 'field', to: 'kind' })),
        ...eitherWay(set('l1', { set: 'type', to: 'categories' }), set('l1', { set: 'field', to: 'kind' })),
      ],
    ],
    [
      'Distingue les tournées par véhicule',
      [
        act(set('l2', { set: 'field', to: 'vehicle' })),
        ...eitherWay(
          set('l2', { set: 'type', to: 'categories' }),
          set('l2', { set: 'field', to: 'vehicle' }),
        ),
      ],
    ],
    [
      'Un dégradé continu pour les zones de collecte, sans classes',
      [act(set('l3', { set: 'type', to: 'gradient' }))],
    ],
    [
      'Remplace les aplats des quartiers par des cercles proportionnels',
      [act(set('l4', { set: 'type', to: 'size' }))],
    ],
    [
      'Montre les réparations des quartiers par un semis de points',
      [act(set('l4', { set: 'type', to: 'dot-density' }))],
    ],
  ],
  palette: [
    ['Passe les zones de collecte en vert', [act(set('l3', { set: 'palette', to: 'green' }))]],
    ['Les quartiers dans les tons orangés', [act(set('l4', { set: 'palette', to: 'orange' }))]],
    ['Dessine les tournées en violet', [act(set('l2', { set: 'palette', to: 'purple' }))]],
    ['Mets les ateliers en rouge', [act(set('l1', { set: 'palette', to: 'red' }))]],
    [
      'Une palette divergente pour les zones de collecte',
      [act(set('l3', { set: 'palette', to: 'diverging' }))],
    ],
    [
      'Inverse les couleurs des zones de collecte : le foncé pour les petites valeurs',
      [act(set('l3', { set: 'reversed', to: true }))],
    ],
  ],
  normalise: [
    [
      'Rapporte les réparations des quartiers au nombre d’habitants',
      [act(set('l4', { set: 'normalise', to: 'population' }))],
    ],
    [
      'Dans les quartiers, je veux les réparations par logement',
      [act(set('l4', { set: 'normalise', to: 'homes' }))],
    ],
    [
      'Montre dans les quartiers les objets donnés par habitant',
      // To another field, the division is left behind: it comes last.
      [act(set('l4', { set: 'field', to: 'donated' }), set('l4', { set: 'normalise', to: 'population' }))],
    ],
    [
      'Des cercles pour les quartiers, avec le nombre de réparations sans le diviser par la surface',
      eitherWay(set('l4', { set: 'type', to: 'size' }), set('l4', { set: 'normalise', to: null })),
    ],
  ],
  filter: [
    ['Ne garde que les ateliers de vélo', [act(keep('l1', 'kind', { is: 'one-of', values: ['v1'] }))]],
    [
      'Montre seulement les zones de collecte où le taux de réussite est d’au moins 50',
      [act(keep('l3', 'rate', { is: 'between', from: 50, to: null }))],
    ],
    [
      'Garde les quartiers entre 1000 et 5000 habitants',
      [act(keep('l4', 'population', { is: 'between', from: 1000, to: 5000 }))],
    ],
    [
      'Uniquement les ateliers ouverts en 2024',
      [act(keep('l1', 'opened', { is: 'period', period: { kind: 'year', year: 2024 } }))],
    ],
  ],
  label: [
    ['Écris le nom de chaque quartier sur la carte', [act(label('l4', 'name'))]],
    ['Affiche le type à côté de chaque atelier', [act(label('l1', 'kind'))]],
    ['Je veux lire le taux de réussite sur les zones de collecte', [act(label('l3', 'rate'))]],
    ['Retire les étiquettes des tournées', [act(label('l2', null))]],
  ],
  basemap: [
    ['Enlève le fond de carte', [act(basemap('none'))]],
    ['Mets le fond de carte en gris', [act(basemap(null, true))]],
    ['Reprends le fond enregistré dans la carte web', [act(basemap('web-map'))]],
  ],
  grey: [
    ['Cette carte sera imprimée en noir et blanc', [act(GREY)]],
    ['Prépare la carte pour une photocopieuse sans couleur', [act(GREY)]],
  ],
  ambiguous: [
    ['Change le nombre de classes', ASK],
    ['Mets une autre couleur sur une des couches', ASK],
  ],
};

export const STYLES: readonly Case[] = Object.entries(FAMILIES).flatMap(([family, rows]) =>
  rows.map(
    ([request, accept], i): Case => ({
      ...{ id: `style-${family}-${i + 1}`, set: 'style', page: 'map', selection: ['map-1'] },
      ...{ request, accept },
    }),
  ),
);
