import { LOCATED, SECTORS, SETTINGS, WAIT_TIME, ZONES } from '@mapstudio/data/testing';
import { expect, test } from 'vitest';
import { addressOf, type Flow, periodsFor, readFlow, stepOf, zoningsFor } from './flow.ts';

const id = 'workshop';
const subjects = [{ id, version: 1, name: 'Atelier', description: '', icon: null }];
const settings = { ...SETTINGS, subjects, indicators: [LOCATED], zonings: [ZONES, SECTORS] };
const read = (search: string) => readFlow(search, settings);
const NOTHING: Flow = { subject: null, entity: null, period: null, format: null, back: null };

test('an address leads to the first step without an answer', () => {
  expect(stepOf(read(''))).toBe('subject');
  expect(stepOf(read(`subject=${id}`))).toBe('place');
  expect(stepOf(read(`subject=${id}&period=month`))).toBe('format');
  expect(stepOf(read(`subject=${id}&period=month&format=square`))).toBe('variant');
  // Of a step that comes back, never further than the answers.
  expect(stepOf(read(`subject=${id}&period=month&format=square&step=place`))).toBe('place');
  expect(stepOf(read(`subject=${id}&step=format`))).toBe('place');
});
test('what is not valid is not there', () => {
  expect(read('subject=inconnu&period=month&format=square')).toEqual(NOTHING);
  expect(read('code=%27%20OR%201%3D1')).toEqual(NOTHING);
  const wrong = [
    'level=zone',
    'code=Z01',
    'level=nowhere&code=Z01',
    `level=zone&code=${'Z'.repeat(41)}`,
    'period=constructor',
    'format=toString',
    'step=away',
  ];
  for (const one of wrong) expect(read(`subject=${id}&${one}`)).toEqual({ ...NOTHING, subject: id });
});
test('the address gives the same answers back', () => {
  const flow: Flow = {
    ...{ subject: id, entity: { level: ZONES.id, code: 'Z 1&x=é' }, period: '12-months' },
    ...{ format: 'story', back: 'place' },
  };
  const address = addressOf(flow);
  expect(address).toMatch(/^\/new\?/);
  expect(read(new URL(address, 'https://app.example').search)).toEqual(flow);
  expect(addressOf(NOTHING)).toBe('/new');
});
test('only the places and the periods that have something to show', () => {
  expect(zoningsFor(id, settings).map(({ id }) => id)).toEqual([ZONES.id, SECTORS.id]);
  expect(zoningsFor(id, { ...settings, indicators: [{ ...LOCATED, entityFields: {} }] })).toEqual([]);
  expect(periodsFor(id, null, settings)).toEqual(['month', 'quarter', 'year', '12-months']);
  const byYear = { ...LOCATED, date: { field: 'day', precision: 'day', finest: 'year' } } as const;
  expect(periodsFor(id, null, { ...settings, indicators: [byYear] })).toEqual(['year', '12-months']);
  // Without a date, a period changes nothing.
  expect(periodsFor(id, null, { ...settings, indicators: [{ ...WAIT_TIME, date: null }] })).toEqual([]);
});
