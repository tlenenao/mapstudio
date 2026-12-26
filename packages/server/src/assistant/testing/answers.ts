import type { Action, ActionName } from '@mapstudio/core';
import type { Expected, PartialAction } from './judge.ts';

// What a case may leave open. Another field that lacks is an error of the case: the schema refuses it.
const OPEN: { [N in ActionName]?: Partial<Extract<Action, { do: N }>> } = {
  create: { period: { kind: 'last-complete', unit: 'year' }, format: 'a4-portrait', angle: null },
  'add-data': { slot: null, kind: null },
  move: { index: 0 },
  resize: { rows: 6 },
};
export function completed(action: PartialAction): object {
  const whole = { ...OPEN[action.do], ...action };
  if (action.do !== 'set-grouping' || action.by?.kind !== 'dimension') return whole;
  return { ...whole, by: { limit: 12, ...action.by } };
}
/** An answer that `judge` finds right, for a provider that is not a model. */
export function written(one: Expected): string {
  const ask = { kind: 'ask', question: 'Lequel ?', choices: ['Les réparations', 'Les délais'] };
  const other = one.kind === 'ask' ? ask : { kind: 'answer' };
  const result =
    one.kind === 'act' ? { kind: 'act', actions: one.actions.map(completed), again: false } : other;
  return JSON.stringify({ say: 'Voici.', result });
}
