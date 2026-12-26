import {
  type AppSettings,
  type Catalogue,
  DOSSIER_TEMPLATE,
  defaultsFor,
  type Entity,
  type FormatId,
  formatIdSchema,
  layerId,
  MAP_TEMPLATES,
  type Period,
  readEntry,
  TEMPLATES,
  variantsOf,
  type Zoning,
} from '@mapstudio/core';

export const STEPS = ['subject', 'place', 'format', 'variant'] as const;
export type Step = (typeof STEPS)[number];
export const PERIODS = {
  month: { kind: 'last-complete', unit: 'month' },
  quarter: { kind: 'last-complete', unit: 'quarter' },
  year: { kind: 'last-complete', unit: 'year' },
  '12-months': { kind: 'last-months', count: 12 },
} as const satisfies Record<string, Period>;
export type PeriodId = keyof typeof PERIODS;

/** What the address says. Null: not chosen yet, or not valid. */
export type Flow = {
  subject: string | null;
  entity: Entity | null;
  period: PeriodId | null;
  format: FormatId | null;
  /** The step to come back to, whatever is chosen after it. */
  back: Step | null;
  /** That of the map this person comes from. Only compared with those of the indicators: nothing is asked of it. */
  layer: string | null;
  /** Of the Portal, for the pages that show a map. Checked before it is used: see `webmap.ts`. */
  webmap: string | null;
  /** The map had a filter. The figures are without it: this is said at every step. */
  isFilterLeft: boolean;
};
export type Offered = Pick<AppSettings, 'subjects' | 'indicators' | 'zonings' | 'thresholds'>;

export const catalogueOf = (
  { subjects, indicators, zonings, thresholds }: Offered,
  webmap: string | null = null,
): Catalogue => ({
  ...{ subjects, indicators, zonings, thresholds },
  templates: [...TEMPLATES, ...(webmap === null ? [] : MAP_TEMPLATES), DOSSIER_TEMPLATE],
});
/** Those that have something to show, from this layer if there is one. */
export const subjectsOf = ({ subjects, indicators }: Offered, layer: string | null = null) =>
  subjects.filter(({ id }) =>
    indicators.some(
      ({ subject, source }) =>
        subject === id && (layer === null || layerId(source.layerUrl) === layerId(layer)),
    ),
  );
export const zoningsFor = (subject: string, { zonings, indicators }: Offered): Zoning[] =>
  zonings.filter(({ id }) =>
    indicators.some((one) => one.subject === subject && Object.hasOwn(one.entityFields, id)),
  );
const PERIOD_IDS = Object.keys(PERIODS) as PeriodId[];
/** None: these indicators have no date. */
export function periodsFor(subject: string, entity: Entity | null, offered: Offered): PeriodId[] {
  if (!offered.indicators.some((one) => one.subject === subject && one.date)) return [];
  const catalogue = catalogueOf(offered);
  const shows = (id: PeriodId) =>
    variantsOf({ subject, entity, period: PERIODS[id], format: 'a4-portrait' }, catalogue).length > 0;
  return PERIOD_IDS.filter(shows);
}
export function firstPeriod(subject: string, offered: Offered): PeriodId {
  const { period } = defaultsFor(subject, catalogueOf(offered), '');
  return period.kind === 'last-complete' ? period.unit : 'year';
}
/** The one asked for, or the usual one, if it has something to show. */
export function periodFor(
  subject: string,
  entity: Entity | null,
  offered: Offered,
  asked: PeriodId | null = null,
): PeriodId {
  const periods = periodsFor(subject, entity, offered);
  const wanted = asked ?? firstPeriod(subject, offered);
  return periods.includes(wanted) ? wanted : (periods[0] ?? wanted);
}

const NOTHING: Flow = {
  ...{ subject: null, entity: null, period: null, format: null, back: null },
  ...{ layer: null, webmap: null, isFilterLeft: false },
};
const isUnread = (ignored: readonly string[]) => ignored.includes('*') || ignored.includes('v');

/**
 * Anybody can forge an address: it only chooses among what is offered. Whether an entity exists is only known with
 * the list of its zoning: see `Create`.
 */
export function readFlow(search: string, offered: Offered, isTrusted: (address: string) => boolean): Flow {
  const entry = readEntry(search);
  if (isUnread(entry.ignored)) return NOTHING;
  const params = new URLSearchParams(search);
  const oneOf = <T extends string>(all: readonly T[], name: string): T | null => {
    const [value, ...others] = params.getAll(name);
    return others.length > 0 ? null : (all.find((one) => one === value) ?? null);
  };
  const isKnown =
    entry.layer !== null && isTrusted(entry.layer) && subjectsOf(offered, entry.layer).length > 0;
  const layer = isKnown ? entry.layer : null;
  const ofLayer = layer === null ? [] : subjectsOf(offered, layer);
  const asked = oneOf(
    subjectsOf(offered).map(({ id }) => id),
    'subject',
  );
  const subject = asked ?? (ofLayer.length === 1 ? (ofLayer[0]?.id ?? null) : null);
  const zonings = subject === null ? offered.zonings : zoningsFor(subject, offered);
  const entity = zonings.some(({ id }) => id === entry.entity?.level) ? entry.entity : null;
  const webmap = oneOf(
    params.getAll('webmap').filter((id) => /^[\da-f]{32}$/.test(id)),
    'webmap',
  );
  const isFilterLeft = entry.filter.length > 0 || entry.ignored.includes('filter');
  if (subject === null) return { ...NOTHING, entity, layer, webmap, isFilterLeft };
  // A layer and a place answer the first two questions.
  const usual = asked === null && entity ? periodFor(subject, entity, offered) : null;
  return {
    ...{ subject, entity, layer, webmap, isFilterLeft },
    period: oneOf(PERIOD_IDS, 'period') ?? usual,
    format: oneOf(formatIdSchema.options, 'format'),
    back: oneOf(STEPS, 'step'),
  };
}
export function addressOf(flow: Partial<Flow>): string {
  const { subject, entity, period, format, back, layer, webmap, isFilterLeft } = flow;
  const said = Object.entries({ subject, ...entity, period, format, step: back, layer, webmap });
  const search = new URLSearchParams(said.flatMap(([key, value]) => (value ? [[key, value]] : [])));
  // Without a value, as an application does for a filter that it cannot write.
  if (isFilterLeft) search.set('filter', '');
  return search.size > 0 ? `/new?${search}` : '/new';
}

export type LeftOut = 'link' | 'layer' | 'indicator' | 'place';
/** What the address asked for that is not in the flow, but for the filter. */
export function leftOut(search: string, flow: Flow): LeftOut[] {
  const { layer, ignored } = readEntry(search);
  if (isUnread(ignored)) return ['link'];
  const params = new URLSearchParams(search);
  return [
    ...(ignored.includes('layer') ? (['layer'] as const) : []),
    ...(layer !== null && flow.layer === null ? (['indicator'] as const) : []),
    ...(!flow.entity && (params.has('level') || params.has('code')) ? (['place'] as const) : []),
  ];
}

/** The first one without an answer, or the one to come back to if it is before. */
export function stepOf({ subject, period, format, back }: Flow): Step {
  const next = subject === null ? 0 : period === null ? 1 : format === null ? 2 : 3;
  return STEPS[Math.min(next, back === null ? next : STEPS.indexOf(back))] as Step;
}
