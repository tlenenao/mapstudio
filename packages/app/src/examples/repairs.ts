// A repair workshop that does not exist. Written in version 2 of the definitions and never rewritten for a later one:
// `parseDefinition` migrates them. So nothing here comes from the current schema.
type Place = Record<string, unknown>;
type Column = { name: string; kind: 'text' | 'number' };
type Row = (string | number)[];

const SOURCE = { source: 'Données imaginaires', date: '2026-01-05' };
const ACCENT = '#b4470f';
const PRIMARY = '#1f5a96';
const SURFACE = '#f3f5f7';

const text = (name: string): Column => ({ name, kind: 'text' });
const number = (name: string): Column => ({ name, kind: 'number' });
const table = (id: string, name: string, columns: Column[], rows: Row[]) => ({
  ...{ id, name, columns, rows },
  ...SOURCE,
});

const slot = (slot: string, order: number, cols: number, rows: number): Place => ({
  ...{ mode: 'grid', slot, order },
  span: { cols, rows },
});
const free = (x: number, y: number, width: number, height: number, z: number): Place => ({
  ...{ mode: 'free', slot: null, density: null, rect: { x, y, width, height } },
  ...{ rotation: 0, z },
});

const base = (id: string, placement: Place) => ({ id, mode: 'locked', placement, alt: null });
const paragraph = (kind: string, words: string) => ({ kind, align: 'left', runs: [{ text: words }] });
const words = (id: string, placement: Place, role: string, ...lines: string[]) => ({
  ...{ ...base(id, placement), type: 'text', role },
  text: lines.map((line) => paragraph('body', line)),
});
// A heading, then what it announces.
const section = (id: string, placement: Place, title: string, kind: string, ...lines: string[]) => ({
  ...{ ...base(id, placement), type: 'text', role: 'body' },
  text: [paragraph('heading', title), ...lines.map((line) => paragraph(kind, line))],
});
// Written by the application from the data.
const sources = (placement: Place) => ({ ...words('sources', placement, 'sources'), mode: 'auto' });
const data = (table: string, previous: number | null) => ({
  ...{ from: 'table', table, label: 0, value: 1 },
  ...{ previous, with: [] },
});
const figure = (table: string, placement: Place, label: string, previous: number | null = null) => ({
  ...{ ...base(`${table}-figure`, placement), type: 'kpi', kind: 'figure' },
  ...{ target: null, data: data(table, previous), label },
});
const chart = (
  table: string,
  placement: Place,
  kind: string,
  title: string,
  previous: number | null = null,
) => ({
  ...{ ...base(`${table}-chart`, placement), type: 'chart', kind, title },
  data: data(table, previous),
  options: { highlight: null, annotations: [], target: null, multiples: false, icon: null },
});
const band = (id: string, placement: Place, color: string) => ({
  ...{ ...base(id, placement), type: 'shape', shape: 'rectangle' },
  paint: { kind: 'solid', color },
});

const infographic = (title: string, theme: string, format: string, tables: unknown[], blocks: unknown[]) => ({
  schemaVersion: 2,
  title: { mode: 'auto', text: title },
  parameters: {
    ...{ theme, format, subject: null, entity: null },
    period: { kind: 'year', year: 2025 },
  },
  mentions: { licence: 'default', note: null },
  template: { ref: 'grid@1', density: 'auto' },
  tables,
  pages: [{ id: 'page-1', blocks }],
  refresh: { every: null },
  export: { formats: ['pdf'], profile: 'standard', bleed: 3 },
});

const YEAR = text('Année');
const OBJECT = text('Type d’objet');
const repaired = () =>
  table('repaired', 'Objets réparés', [YEAR, number('2025'), number('2024')], [['Année', 1248, 1080]]);
const byObject = () =>
  table(
    'objects',
    'Objets réparés',
    [OBJECT, number('2025'), number('2024')],
    [
      ['Petit électroménager', 412, 365],
      ['Vélos', 318, 240],
      ['Informatique', 236, 221],
      ['Textile', 172, 158],
      ['Jouets', 110, 96],
    ],
  );

/** One A4 page, read from top to bottom. */
export function keyFigures(): unknown {
  const title = 'Une année à l’atelier de réparation';
  return infographic(
    ...([title, 'editorial@1', 'a4-portrait'] as const),
    [
      repaired(),
      table('volunteers', 'Bénévoles', [YEAR, number('Bénévoles')], [['2025', 34]]),
      table('waste', 'Déchets évités', [YEAR, number('Tonnes')], [['2025', 4.2]]),
      table(
        'months',
        'Objets réparés',
        [text('Mois'), number('Objets')],
        [
          ...[
            ['Janv.', 92],
            ['Févr.', 98],
            ['Mars', 112],
            ['Avr.', 108],
            ['Mai', 104],
            ['Juin', 110],
          ],
          ...[
            ['Juil.', 78],
            ['Août', 54],
            ['Sept.', 118],
            ['Oct.', 126],
            ['Nov.', 130],
            ['Déc.', 118],
          ],
        ],
      ),
      byObject(),
      table(
        'outcomes',
        'Objets apportés',
        [text('Résultat'), number('Objets')],
        [
          ['Réparés', 1248],
          ['Non réparables', 188],
          ['En attente d’une pièce', 124],
        ],
      ),
    ],
    [
      band('accent', free(-3, -3, 216, 8, 0), ACCENT),
      words('title', slot('banner', 0, 12, 1), 'title', title),
      words('subtitle', slot('banner', 1, 12, 1), 'subtitle', 'Bilan de 2025, en quelques chiffres'),
      figure('repaired', slot('hero', 0, 4, 3), 'objets réparés en 2025'),
      chart('months', slot('hero', 1, 8, 3), 'bar', 'L’automne, saison la plus active'),
      chart('objects', slot('main', 0, 8, 5), 'bar', 'Ce que l’on répare le plus'),
      figure('volunteers', slot('main', 1, 4, 2), 'bénévoles à l’établi'),
      figure('waste', slot('main', 2, 4, 2), 'tonnes de déchets évitées'),
      section(
        'visit',
        slot('main', 3, 8, 3),
        'Comment se passe une visite ?',
        'body',
        'On vient avec un objet en panne et l’on s’installe à côté d’un bénévole. Ensemble, ils cherchent la panne, démontent, nettoient, remplacent ce qui peut l’être. Si une pièce manque, l’objet attend sur une étagère, avec un nom et une date.',
      ),
      chart('outcomes', slot('side', 0, 4, 5), 'donut', 'Que deviennent les objets ?'),
      section(
        'takeaways',
        slot('side', 1, 4, 5),
        'À retenir',
        'bullet',
        'Quatre objets sur cinq repartent réparés.',
        'Un objet réparé sur trois est un petit appareil électroménager.',
        'Novembre est le mois le plus chargé, août le plus calme.',
        'Un objet sur huit ne peut pas être sauvé. Ses pièces en réparent d’autres.',
      ),
      sources(slot('footer', 0, 12, 1)),
    ],
  );
}

/** One landscape page: this year and the one before. */
export function comparison(): unknown {
  const title = 'Le samedi change tout';
  return infographic(
    ...([title, 'institutional@1', 'a4-landscape'] as const),
    [
      repaired(),
      byObject(),
      table(
        'waiting',
        'Attente moyenne, en jours',
        [OBJECT, number('2025'), number('2024')],
        [
          ['Informatique', 12, 15],
          ['Petit électroménager', 9, 14],
          ['Vélos', 6, 11],
          ['Textile', 4, 7],
          ['Jouets', 3, 6],
        ],
      ),
    ],
    [
      band('accent', free(-3, -3, 8, 216, 0), PRIMARY),
      words('title', slot('banner', 0, 12, 1), 'title', title),
      words(
        'standfirst',
        slot('hero', 0, 8, 2),
        'standfirst',
        'En 2025, l’atelier de réparation a ouvert le samedi. Ceux qui travaillent en semaine ont enfin pu venir, et de nouveaux bénévoles les ont rejoints. Résultat, par rapport à 2024 : plus d’objets remis en état, et moins d’attente pour chacun.',
      ),
      figure('repaired', slot('hero', 1, 4, 2), 'objets réparés en 2025', 2),
      chart('objects', slot('main', 0, 8, 5), 'grouped-bar', 'Plus de réparations pour tous les objets', 2),
      chart('waiting', slot('side', 0, 4, 3), 'dumbbell', 'Moins d’attente, en jours', 2),
      section(
        'takeaways',
        slot('side', 1, 4, 2),
        'À retenir',
        'bullet',
        'Les vélos progressent le plus : 78 réparations de plus en un an.',
        'L’attente baisse de trois à cinq jours.',
      ),
      sources(slot('footer', 0, 12, 1)),
    ],
  );
}

/** One A3 poster, whose blocks are placed by hand. */
export function poster(): unknown {
  const title = 'Réparer plutôt que jeter';
  return infographic(
    ...([title, 'sober@1', 'a3-portrait'] as const),
    [
      table(
        'fate',
        'Objets apportés',
        [text('Résultat'), number('Part')],
        [
          ['Réparés', 80],
          ['Non réparables', 12],
          ['En attente d’une pièce', 8],
        ],
      ),
      table('waste', 'Déchets évités', [YEAR, number('Tonnes')], [['2025', 4.2]]),
      table('volunteers', 'Bénévoles', [YEAR, number('Bénévoles')], [['2025', 34]]),
      byObject(),
    ],
    [
      band('top', free(-3, -3, 303, 107, 0), SURFACE),
      band('edge', free(-3, 104, 303, 2, 1), PRIMARY),
      words('overline', free(21, 24, 200, 8, 2), 'overline', 'L’ATELIER DE RÉPARATION'),
      words('title', free(21, 38, 255, 20, 3), 'title', title),
      words(
        'standfirst',
        free(21, 66, 200, 28, 4),
        'standfirst',
        'Un objet en panne n’est pas un déchet. Apportez-le : des bénévoles vous montrent comment lui donner une seconde vie.',
      ),
      chart('fate', free(21, 122, 165, 92, 5), 'waffle', 'Sur 100 objets apportés'),
      figure('waste', free(202, 122, 74, 40, 6), 'tonnes de déchets évitées'),
      figure('volunteers', free(202, 174, 74, 40, 7), 'bénévoles à l’établi'),
      chart('objects', free(21, 228, 255, 80, 8), 'lollipop', 'Ce que l’on a réparé en 2025'),
      band('bottom', free(-3, 322, 303, 101, 9), SURFACE),
      ...[
        ['1. Apportez', 'Venez avec l’objet en panne et, si vous l’avez, sa notice.'],
        ['2. Réparez', 'Installez-vous à l’établi : les outils et les conseils sont sur place.'],
        ['3. Repartez', 'Gardez votre objet, et parlez de l’atelier autour de vous.'],
      ].map(([step = '', how = ''], i) =>
        section(`step-${i + 1}`, free(21 + i * 88, 336, 79, 46, 10 + i), step, 'body', how),
      ),
      sources(free(21, 394, 255, 8, 13)),
    ],
  );
}
