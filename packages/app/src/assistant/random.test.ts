import {
  type Block,
  chartKindSchema,
  contextOf,
  DEFAULT_THEME,
  type Definition,
  type Fact,
  type LayerFacts,
  neutralLayer,
  neutralSpec,
  newDefinition,
  newMapBlock,
  pageOf,
  parseDefinition,
  prepareCharts,
  replyJsonSchema,
  resolve,
  type Statistics,
  type Subject,
  shapesFor,
  TEMPLATES,
  type TurnRequest,
  turnRequestSchema,
} from '@mapstudio/core';
import { HOSTILE } from '@mapstudio/core/testing';
import { FAILURE_RATE, LOCATED, PARTS, SECTORS, ZONES } from '@mapstudio/data/testing';
import { beforeAll, expect, test } from 'vitest';
import { dataBlock, emptyText } from '../blocks/data-blocks.ts';
import type { SeenMap } from '../page/maps.ts';
import { APPLIED, type ListTools, stableIds } from './apply.ts';
import { MAP_APPLIERS, type MapTools } from './map-actions.ts';
import { mapsInput } from './open-maps.ts';
import { isApplied, stepsOf } from './preview.ts';
import { createConversation, type Keys, type Talk } from './turns.ts';
import { answered, spoken } from './words.ts';

// 2,000 answers of a model that writes anything, most of them close to the schema. Another run: RANDOM_SEED=7.
const ANSWERS = 2000;
const SEED = Number(process.env.RANDOM_SEED ?? 1);
const SECRET = 'Une phrase que la personne a écrite';

beforeAll(() => prepareCharts(chartKindSchema.options));

// Numbers of a fixed sequence (mulberry32).
let state = SEED;
function next(): number {
  state = (state + 0x6d2b79f5) | 0;
  let value = Math.imul(state ^ (state >>> 15), 1 | state);
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
  return ((value ^ (value >>> 14)) >>> 0) / 2 ** 32;
}
const chance = (share: number) => next() < share;
const below = (count: number) => Math.floor(next() * count);
const pick = <T>(items: readonly T[]): T => items[below(items.length)] as T;

// ---- What a model may write

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
/** The part of JSON Schema that the providers are given. */
type Schema = {
  anyOf?: Schema[];
  enum?: Json[];
  type?: string | string[];
  format?: string;
  properties?: Record<string, Schema>;
  items?: Schema;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
};
const PLAIN = ['Voici la page.', 'Je change la forme.', 'Que voulez-vous faire ?', 'Les réparations', 'Oui'];
const DAYS = ['2023-01-01', '2024-02-29', '2024-12-31', '2025-06-15'];
/** An answer that the schema accepts. `texts`: for its words. */
function drawn(schema: Schema, texts: readonly string[]): Json {
  const { anyOf, type, properties, items } = schema;
  if (anyOf) return drawn(pick(anyOf), texts);
  if (schema.enum) return pick(schema.enum);
  if (Array.isArray(type)) return drawn({ ...schema, type: pick(type) }, texts);
  switch (type) {
    case 'object':
      return Object.fromEntries(
        Object.entries(properties ?? {}).map(([key, one]) => [key, drawn(one, texts)] as const),
      );
    case 'array': {
      const { minItems: least = 0, maxItems: most = 3 } = schema;
      const length = least + below(Math.min(most, least + 3) - least + 1);
      return Array.from({ length }, () => drawn(items as Schema, texts));
    }
    case 'string':
      return schema.format === 'date' ? pick(DAYS) : pick(texts);
    case 'boolean':
      return chance(0.3);
    case 'integer':
    case 'number': {
      const { minimum: least = 0, maximum: most = 3000 } = schema;
      const value = least + next() * (most - least);
      return type === 'integer' ? Math.round(value) : value;
    }
    case 'null':
      return null;
    default:
      throw new Error(`No example of ${JSON.stringify(schema).slice(0, 200)}`);
  }
}
const JUNK: readonly Json[] = [
  ...[null, true, -1, 0.5, 1e308, '', ' ', '__proto__', 'constructor', '2024-02-31', '{f1.change}', '\u0000'],
  ...['{f1.__proto__}', '\ud800', 'https://a.example/?token=abc', '+12 %', [], {}, [[]], 'x'.repeat(2000)],
  ...HOSTILE,
];
/** Changes one place of this answer, anywhere. */
function spoilt(json: Json): Json {
  if (typeof json !== 'object' || json === null || chance(0.15)) return pick(JUNK);
  if (Array.isArray(json)) {
    if (json.length === 0 || chance(0.2)) return [...json, ...json, pick(JUNK)];
    const at = below(json.length);
    return json.map((one, i) => (i === at ? spoilt(one) : one));
  }
  const keys = Object.keys(json);
  const key = pick(keys);
  if (keys.length === 0 || chance(0.1))
    return { ...json, [pick(['token', 'url', 'constructor'])]: pick(JUNK) };
  if (chance(0.1)) return Object.fromEntries(Object.entries(json).filter(([name]) => name !== key));
  return { ...json, [key]: spoilt(json[key] as Json) };
}
const BROKEN: readonly ((text: string) => string)[] = [
  (text) => text.slice(0, below(text.length)),
  (text) => `\`\`\`json\n${text}\n\`\`\``,
  (text) => text + text,
  (text) => text.replace('{', '{"__proto__":{"say":"a"},'),
  (text) => text.replaceAll('"', "'"),
  () => '',
  () => pick(HOSTILE),
  () => 'null',
  () => '['.repeat(15_000),
  () => ' '.repeat(20_000),
];
function answerTo({ context }: TurnRequest): string {
  const allowed = context.facts.flatMap(({ id, kind, holes }) => shapesFor(id, kind, holes));
  // A sentence with a gap is a fault in a choice, and words without one are never.
  const texts = chance(0.3) ? [...PLAIN, ...allowed] : chance(0.1) ? [...PLAIN, ...HOSTILE] : PLAIN;
  const schema = replyJsonSchema(context) as Schema & { properties: { result: Schema } };
  // Half of the time, actions: a question is as likely for the schema.
  const [act] = schema.properties.result.anyOf ?? [];
  if (act && chance(0.8)) schema.properties.result = act;
  const answer = drawn(schema, texts);
  if (chance(0.55)) return JSON.stringify(answer);
  return chance(0.7) ? JSON.stringify(spoilt(answer)) : pick(BROKEN)(JSON.stringify(answer));
}

// ---- The page

const LAYERS: readonly LayerFacts[] = (['polygon', 'point', 'line'] as const).map((geometry, i) => ({
  ...{ key: `layer-${i}`, title: `Couche ${geometry}`, geometry },
  url: `https://portal.example/server/rest/services/A/FeatureServer/${i}`,
  fields: [
    { name: 'ratio', alias: 'Taux de panne', kind: 'number' },
    { name: 'repairs', alias: 'Réparations', kind: 'number' },
    { name: 'kind', alias: 'Type', kind: 'text' },
    { name: 'done', alias: 'Rendu le', kind: 'date' },
  ],
  ...{ nameField: null, sublayers: [], problem: null },
}));
const SEEN: SeenMap = {
  layers: LAYERS.map((facts) => ({ facts, original: null })),
  ...{ background: [], attributions: [], home: null, written: '' },
  print: {
    rotation: 0,
    layers: LAYERS.map(({ key }) => ({
      ...{ key, kind: 'feature', renderer: 'simple', themes: [], blendMode: 'normal', effect: false },
      ...{ reduction: null, pixelFilter: false, tracks: false, turned: false },
    })),
    basemap: { raster: false, grey: false },
  },
};
const { entityFields, dimensions, references } = LOCATED;
const settings = {
  indicators: [
    LOCATED,
    ...[PARTS, FAILURE_RATE].map((one) => ({ ...one, entityFields, dimensions, references })),
  ],
  subjects: [{ id: 'workshop', version: 1, name: 'Atelier', description: '', icon: null }] as Subject[],
  ...{
    thresholds: [],
    zonings: [ZONES, SECTORS],
    skins: [],
    timeZone: 'UTC',
    policies: [],
    protectedLayers: [],
  },
  maps: { freeColors: true, labelFonts: ['Noto Sans'], printUrl: null, basemap: null },
};
const CLASSES: Statistics = { kind: 'classes', limits: [11, 27, 41, 60], min: 1, max: 99 };
const maps: MapTools = {
  ...{ seen: new Map([['map-1', SEEN]]), settings, styles: new Map(), appliers: MAP_APPLIERS },
  // Not those that were asked for: a map may answer anything too.
  answerTo: () =>
    chance(0.1)
      ? null
      : chance(0.1)
        ? { failed: 'La couche ne répond pas.' }
        : pick([{ kind: 'none' }, CLASSES]),
};
const FACT = {
  ...{ id: 'change:repairs', kind: 'change', indicator: 'repairs@1', word: 'down', sense: 'neutral' },
  ...{ subject: { name: 'Réparations', sentence: null }, provisional: false, score: 1 },
  values: {
    change: { kind: 'number', value: -12, unit: '%', decimals: 0 },
    compared: { kind: 'name', text: 'previous-period' },
  },
} as Fact;
function firstPage(): Definition {
  const definition = newDefinition('page-1');
  definition.parameters.period = { kind: 'year', year: 2024 };
  const typed = emptyText('body', 'text-1');
  if (typed.type === 'text') typed.text = [{ kind: 'body', align: 'left', runs: [{ text: SECRET }] }];
  const map = newMapBlock('map-1', { mode: 'grid', slot: 'main', order: 9, span: null }, 'a'.repeat(32));
  // Of no use to the assistant without a style of their own.
  map.layers = LAYERS.map((facts) => {
    const spec = { ...neutralSpec('classes'), field: 'ratio' };
    const renderer = resolve(spec, CLASSES, facts, DEFAULT_THEME);
    return { ...neutralLayer(facts.key, facts.url), style: { from: null, spec, renderer, edited: false } };
  });
  pageOf(definition).blocks = [
    emptyText('title', 'title-1'),
    dataBlock('kpi', 'kpi-1', LOCATED),
    dataBlock('chart', 'main-1', LOCATED),
    typed,
    map,
  ] as Block[];
  return parseDefinition(definition);
}
const toolsFor = (keys: Keys): ListTools => ({
  ...{ ...keys, page: 0, settings, maps, settle: ({ definition }) => definition },
  idOf: stableIds(() => crypto.randomUUID()),
});
const contextFor = (definition: Definition, request: string) =>
  contextOf({
    ...{ definition, page: 0, request, settings, can: APPLIED, templates: TEMPLATES, facts: [FACT] },
    selection: chance(0.5) ? ['main-1'] : [],
    entities: [{ level: ZONES.id, code: 'Z01', name: 'Ambre' }],
    kinds: chartKindSchema.options,
    maps: mapsInput(maps.seen, settings, []),
  });

test(`${ANSWERS} answers at random: no exception, no definition that is not valid, nothing typed that leaves`, async () => {
  let page = firstPage();
  let answers = 0;
  const seen = { applied: new Set<string>(), refused: 0, ends: new Map<string, number>() };
  const turns: TurnRequest[] = [];
  let last: Talk | null = null;
  const { tell } = createConversation({
    ask: async (turn) => {
      answers++;
      turns.push(turn);
      return answerTo(turn);
    },
    onChange: (talk) => {
      last = talk;
    },
  });
  while (answers < ANSWERS) {
    const before = JSON.stringify(page);
    const request = pick([
      'en barres',
      'un titre plus court',
      'la carte en vert, avec 5 classes',
      'et en 2024 ?',
    ]);
    const talk = await tell(request, async (actions, keys) => {
      const { definition } = stepsOf(actions, page, toolsFor(keys));
      return contextFor(definition, request);
    });
    expect(last).toBe(talk);
    const end = talk.status === 'fallback' ? talk.reason : talk.status;
    seen.ends.set(end, (seen.ends.get(end) ?? 0) + 1);
    if ('say' in talk)
      for (const read of [spoken, answered]) expect(read(talk.say, talk.keys.facts).text).not.toMatch(/[{}]/);
    if (talk.status !== 'proposed') continue;
    const { steps, definition } = stepsOf(talk.actions, page, toolsFor(talk.keys));
    expect(steps).toHaveLength(talk.actions.length);
    for (const step of steps) {
      if (isApplied(step)) seen.applied.add(talk.actions[step.index]?.do ?? '');
      else seen.refused++;
    }
    expect(parseDefinition(definition)).toEqual(definition);
    // A proposal is only looked at.
    expect(JSON.stringify(page)).toBe(before);
    // Some are applied, and the page goes on from there.
    if (chance(0.3)) page = definition;
    if (chance(0.05)) page = firstPage();
  }

  for (const turn of turns) expect(turnRequestSchema.parse(turn)).toEqual(turn);
  expect(JSON.stringify(turns)).not.toContain(SECRET);
  // The test would say nothing if all of them were refused. Two need a list that is
  // empty here, and the editor leaves the background and the labels to its own panel.
  expect([...seen.applied].toSorted()).toEqual(
    APPLIED.filter(
      (name) => !['use-style', 'set-theme', 'set-basemap', 'set-labels'].includes(name),
    ).toSorted(),
  );
  expect(seen.refused).toBeGreaterThan(100);
  expect([...seen.ends.keys()].toSorted()).toEqual(['answered', 'asked', 'not-understood', 'proposed']);
  expect(Math.min(...seen.ends.values())).toBeGreaterThan(20);
}, 120_000);
