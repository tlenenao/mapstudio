import { type Reply, shapesFor } from '@mapstudio/core';

/** `repaired`: the answer to a repair of the same request. `text`: what the model wrote, valid or not. */
export type Recording = { request: string; step: 1 | 2 | 3; repaired: boolean; text: string };

const byHand = (request: string, reply: Reply, changes: Partial<Recording> = {}): Recording => ({
  ...{ request, step: 1, repaired: false, text: JSON.stringify(reply) },
  ...changes,
});
const act = (
  say: string,
  actions: Extract<Reply['result'], { kind: 'act' }>['actions'],
  again = false,
): Reply => ({ say, result: { kind: 'act', actions, again } });

const BY_SECTOR = 'répartis les réparations par secteur';
const grouped = (dimension: string) =>
  act('Je répartis les réparations par secteur.', [
    { do: 'set-grouping', block: 'main-1', by: { kind: 'dimension', dimension, limit: 8 } },
  ]);

// The sentences are those of the core package, never written here.
const CHANGE = shapesFor('f1', 'change', ['subject', 'direction', 'change', 'compared']).at(-1) as string;

/**
 * WRITTEN BY HAND, for the page of `sampleContext`: no model gave these answers, and they say nothing of what one
 * would answer. Captures will replace them.
 */
export const RECORDINGS: readonly Recording[] = [
  byHand(
    'ce graphique en barres triées',
    act('Je passe ce graphique en barres triées.', [{ do: 'set-chart', block: 'main-1', kind: 'ranking' }]),
  ),
  byHand(
    'ajoute le délai moyen',
    act('J’ajoute un chiffre clé sur le délai moyen.', [
      { do: 'add-data', as: 'kpi', indicator: 'wait-time@2', slot: 'side', kind: null },
    ]),
  ),
  byHand(
    'compare avec l’année précédente',
    act('Je compare les réparations avec l’année précédente.', [
      { do: 'set-compare', block: 'kpi-1', compare: 'previous-year' },
      { do: 'set-compare', block: 'main-1', compare: 'previous-year' },
    ]),
  ),
  byHand(
    'passe la page en paysage',
    act('Je passe la page en paysage.', [{ do: 'set-format', format: 'a4-landscape' }]),
  ),
  byHand('enlève ce bloc', act('J’enlève le bloc sélectionné.', [{ do: 'remove', blocks: ['main-1'] }])),
  byHand(
    'un titre plus court',
    act('Je propose un titre plus court.', [{ do: 'write-text', block: 'title-1', text: CHANGE }]),
  ),
  byHand('que faut-il retenir', { say: `${CHANGE}.`, result: { kind: 'answer' } }),
  // The first answer names a dimension that does not exist, the second one is right.
  byHand(BY_SECTOR, grouped('district')),
  byHand(BY_SECTOR, grouped('sector'), { repaired: true }),
  // In two turns.
  byHand(
    'une page sur les pièces, avec le thème nuit',
    act(
      'Je crée une page sur les pièces détachées.',
      [
        {
          ...{ do: 'create', subject: 'stock', entity: null, format: 'a4-portrait', angle: null },
          period: { kind: 'last-complete', unit: 'year' },
        },
      ],
      true,
    ),
  ),
  byHand(
    'une page sur les pièces, avec le thème nuit',
    act('J’applique le thème nuit.', [{ do: 'set-theme', theme: 'night@1' }]),
    { step: 2 },
  ),
];
