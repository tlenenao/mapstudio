import { deflateSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { alone, isCleanPdf, templateOf, webMapFor } from './maps.ts';

const TOKEN = 'token-of-the-job';
const isTrusted = (address: string) => address.startsWith('https://own.example/');
const layer = (id: string, changes: object = {}) => ({
  ...{ id, url: `https://own.example/arcgis/rest/services/${id}/FeatureServer/0`, opacity: 1 },
  ...changes,
});
const template = (...operationalLayers: object[]) =>
  templateOf(
    JSON.stringify({
      mapOptions: {
        extent: {
          xmin: 0,
          ymin: 0,
          xmax: 100,
          ymax: 50,
          spatialReference: { wkid: 102100, latestWkid: 3857 },
        },
        ...{ scale: 1000, rotation: 30 },
      },
      operationalLayers,
      exportOptions: { dpi: 96, outputSize: [1, 1], enablePdfAccessibility: true },
    }),
  );
const extent = { x: 500, y: 600, wkid: 3857, scale: 10_000 };
const SIZE = { width: 100, height: 50 };
const written = (...given: Parameters<typeof webMapFor>) =>
  JSON.parse(webMapFor(...given)?.(TOKEN) ?? 'null');
const DEFINED = (sql: string) => ({ layerDefinition: { definitionExpression: sql } });

test('the place and the size of the entity, or those that the author chose', () => {
  const auto = written(template(), { extent, filters: [] }, SIZE, isTrusted);
  // 100 mm at 1:10 000 are a kilometre.
  expect(auto.mapOptions).toMatchObject({ scale: 10_000, rotation: 30 });
  expect(auto.mapOptions.extent).toMatchObject({ xmin: 0, xmax: 1000, ymin: 350, ymax: 850 });
  expect(auto.exportOptions).toEqual({ dpi: 300, outputSize: [1181, 591], enablePdfAccessibility: true });
  const fixed = written(template(), { extent: null, filters: [] }, SIZE, isTrusted);
  expect(fixed.mapOptions.scale).toBe(1000);
  expect(fixed.mapOptions.extent).toMatchObject({ xmin: 0, xmax: 100, ymin: 0, ymax: 50 });
  // Coordinates of another projection.
  const other = { extent: { ...extent, wkid: 2154 }, filters: [] };
  expect(webMapFor(template(), other, SIZE, isTrusted)).toBeNull();
});
test('only the layers of this scale, which no longer depend on it', () => {
  const layers = [
    layer('always'),
    layer('close', { minScale: 5000, maxScale: 0 }),
    layer('far', { minScale: 0, maxScale: 20_000 }),
    layer('here', { minScale: 10_000, maxScale: 10_000 }),
  ];
  const { operationalLayers } = written(template(...layers), { extent, filters: [] }, SIZE, isTrusted);
  expect(operationalLayers.map(({ id, minScale, maxScale }: never) => [id, minScale, maxScale])).toEqual([
    ['always', 0, 0],
    ['here', 0, 0],
  ]);
});
test('the filter of the entity in its place, and nothing at all without it', () => {
  const layers = [
    layer('both', DEFINED('(a = 1) AND (1=0)')),
    layer('all', DEFINED('(1=0)')),
    layer('lost', DEFINED('(1=0)')),
    layer('own', DEFINED('a = 1')),
  ];
  // What a text would write by itself in place of `$&`.
  const filters = [
    { layer: 'both', sql: "(code = '$&')" },
    { layer: 'all', sql: '' },
    { layer: 'own', sql: '(b = 2)' },
  ];
  const { operationalLayers } = written(template(...layers), { extent, filters }, SIZE, isTrusted);
  expect(
    operationalLayers.map(
      (one: { layerDefinition: { definitionExpression: string } }) =>
        one.layerDefinition.definitionExpression,
    ),
  ).toEqual(["(a = 1) AND ((code = '$&'))", '(1=1)', '(1=0)', 'a = 1']);
});
test('the token goes to the trusted servers only', () => {
  const other = 'https://other.example/arcgis/rest/services/x/FeatureServer/0';
  const own = 'https://own.example/tiles';
  const layers = [
    layer('own'),
    layer('other', { url: other }),
    layer('tiles', { url: undefined, styleUrl: own, additionalTokens: [{ url: own }, { url: other }] }),
    layer('kinds', { layerType: 'SubtypeGroupLayer', layers: [{ id: 'a' }, { id: 'b' }] }),
  ];
  const { operationalLayers } = written(template(...layers), { extent, filters: [] }, SIZE, isTrusted);
  const [first, second, tiles, kinds] = operationalLayers;
  expect(first.token).toBe(TOKEN);
  expect(JSON.stringify(second)).not.toContain(TOKEN);
  expect([tiles.token, tiles.additionalTokens]).toEqual([TOKEN, [{ url: own, token: TOKEN }]]);
  expect([kinds.token, kinds.layers]).toEqual([undefined, [{ id: 'a' }, { id: 'b', token: TOKEN }]]);
});

const pdf = (content: string | Uint8Array, end = '%%EOF') =>
  Buffer.concat([
    Buffer.from('%PDF-1.7\n1 0 obj << /Length 9 >>\nstream\r\n'),
    Buffer.from(content as string),
    Buffer.from(`\nendstream endobj\n${end}\n`),
  ]);
test('a printed map is a whole PDF, without a token even where it is packed', async () => {
  const isClean = (file: Uint8Array) => isCleanPdf(file, [TOKEN]);
  const noise = 'q 1 0 0 1 0 0 cm Q '.repeat(20_000);
  expect(await isClean(pdf(deflateSync(noise)))).toBe(true);
  expect(await isClean(pdf('x is only a picture'))).toBe(true);
  expect(await isClean(pdf(`?token=${TOKEN}`))).toBe(false);
  expect(await isClean(pdf(deflateSync(`${noise}${TOKEN}${noise}`)))).toBe(false);
  expect(await isClean(pdf('cut', ''))).toBe(false);
  expect(await isClean(Buffer.from('<html>%%EOF'))).toBe(false);
  // After another part, which is damaged.
  const damaged = pdf(Buffer.concat([deflateSync(noise).subarray(0, 100)]));
  expect(await isClean(Buffer.concat([damaged, pdf(deflateSync(TOKEN))]))).toBe(false);
});
test('one page with maps at a time, and one that gives up lets nobody in before its turn', async () => {
  const seen: string[] = [];
  const never = new AbortController().signal;
  const stop = new AbortController();
  const { promise, resolve } = Promise.withResolvers<void>();
  const work = (name: string, until?: Promise<void>) => async () => {
    seen.push(`${name} in`);
    await until;
    seen.push(`${name} out`);
  };
  const first = alone(never, work('first', promise));
  const second = alone(stop.signal, work('second'));
  const third = alone(never, work('third'));
  stop.abort(new Error('cancelled'));
  await expect(second).rejects.toThrow('cancelled');
  await new Promise((done) => setTimeout(done, 5));
  expect(seen).toEqual(['first in']);
  resolve();
  await Promise.all([first, third]);
  expect(seen).toEqual(['first in', 'first out', 'third in', 'third out']);
  // A failure does not hold the next one.
  await expect(alone(never, () => Promise.reject(new Error('failed')))).rejects.toThrow('failed');
  await alone(never, work('last'));
  expect(seen.at(-1)).toBe('last out');
});
