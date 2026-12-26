import type { Angle, ChartKind } from '@mapstudio/core';
import { angles, into } from './assistant.ts';

/** What the assistant suggests when no model answers. */
export const suggestions = {
  form: (kind: string) => `Changer de forme : ${kind}`,
  // `kind`: the form that the block takes with it.
  compare: (name: string, kind: ChartKind | null) =>
    `Comparer « ${name} » à l’année précédente${kind ? `, ${into(kind)}` : ''}`,
  create: (angle: Angle) => `Composer une nouvelle page : ${angles[angle]}`,
};
