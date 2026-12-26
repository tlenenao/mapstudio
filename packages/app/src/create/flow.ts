import {
  type AppSettings,
  type Catalogue,
  defaultsFor,
  type Entity,
  entitySchema,
  type FormatId,
  formatIdSchema,
  type Period,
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
};
export type Offered = Pick<AppSettings, 'subjects' | 'indicators' | 'zonings'>;

export const catalogueOf = ({ subjects, indicators, zonings }: Offered): Catalogue => ({
  ...{ subjects, indicators, zonings, templates: TEMPLATES },
});
/** Those that have something to show. */
export const subjectsOf = ({ subjects, indicators }: Offered) =>
  subjects.filter(({ id }) => indicators.some(({ subject }) => subject === id));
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

/** Whether an entity exists is only known with the list of its zoning: see `Create`. */
export function readFlow(search: string, offered: Offered): Flow {
  const params = Object.fromEntries(new URLSearchParams(search));
  const oneOf = <T extends string>(all: readonly T[], value: string | undefined): T | null =>
    all.find((one) => one === value) ?? null;
  const subject = subjectsOf(offered).find(({ id }) => id === params.subject)?.id ?? null;
  if (subject === null) return { subject, entity: null, period: null, format: null, back: null };
  const { data: entity = null } = entitySchema.safeParse({ level: params.level, code: params.code });
  return {
    subject,
    entity: zoningsFor(subject, offered).some(({ id }) => id === entity?.level) ? entity : null,
    period: oneOf(PERIOD_IDS, params.period),
    format: oneOf(formatIdSchema.options, params.format),
    back: oneOf(STEPS, params.step),
  };
}
export function addressOf({ subject, entity, period, format, back }: Partial<Flow>): string {
  const said = Object.entries({ subject, ...entity, period, format, step: back });
  const search = new URLSearchParams(said.flatMap(([key, value]) => (value ? [[key, value]] : [])));
  return search.size > 0 ? `/new?${search}` : '/new';
}

/** The first one without an answer, or the one to come back to if it is before. */
export function stepOf({ subject, period, format, back }: Flow): Step {
  const next = subject === null ? 0 : period === null ? 1 : format === null ? 2 : 3;
  return STEPS[Math.min(next, back === null ? next : STEPS.indexOf(back))] as Step;
}
