// Two backgrounds without any place name: vector tiles that hold one square of ground, and image tiles of one colour.
import { crc32, deflateSync } from 'node:zlib';
import { type Box, CENTER, MERCATOR, SERVER } from './layers.ts';
import { UnknownRequest } from './sql.ts';

export const VECTOR_TILES = `${SERVER}/rest/services/Atlas/Ground/VectorTileServer`;
export const IMAGE_TILES = `${SERVER}/rest/services/Atlas/Plain/MapServer`;
export const STYLE = `${VECTOR_TILES}/resources/styles/root.json`;
export const COLORS = { water: [222, 232, 238], ground: [240, 238, 230], plain: [226, 230, 222] };
// Wider than the zones: its edges are seen around them.
export const GROUND: Box = {
  xmin: CENTER[0] - 65_000,
  ymin: CENTER[1] - 45_000,
  xmax: CENTER[0] + 65_000,
  ymax: CENTER[1] + 45_000,
};

const HALF = 20037508.342787;
const WORLD = { xmin: -HALF, ymin: -HALF, xmax: HALF, ymax: HALF, spatialReference: MERCATOR };
const tileInfo = (size: number, format: string) => ({
  rows: size,
  cols: size,
  dpi: 96,
  format,
  compressionQuality: 0,
  origin: { x: -HALF, y: HALF },
  spatialReference: MERCATOR,
  lods: Array.from({ length: 20 }, (_, level) => {
    const resolution = (2 * HALF) / size / 2 ** level;
    return { level, resolution, scale: (resolution * 96) / 0.0254 };
  }),
});

const varint = (value: number): number[] =>
  value < 128 ? [value] : [(value % 128) + 128, ...varint(Math.floor(value / 128))];
const block = (field: number, bytes: readonly number[]) => [
  ...varint(field * 8 + 2),
  ...varint(bytes.length),
  ...bytes,
];
const number = (field: number, value: number) => [...varint(field * 8), ...varint(value)];
const zigzag = (value: number) => varint(value < 0 ? -2 * value - 1 : 2 * value);

/** A tile in the Mapbox Vector Tile format, version 2. Empty away from the ground. */
export function vectorTile(z: number, y: number, x: number): Buffer {
  const EXTENT = 4096;
  const size = (2 * HALF) / 2 ** z;
  // A little beyond the edges, so that no seam shows.
  const cut = (value: number) => Math.round(Math.min(EXTENT + 64, Math.max(-64, value)));
  const across = (value: number) => cut(((value + HALF) / size - x) * EXTENT);
  const down = (value: number) => cut(((HALF - value) / size - y) * EXTENT);
  const [left, right, top, bottom] = [
    across(GROUND.xmin),
    across(GROUND.xmax),
    down(GROUND.ymax),
    down(GROUND.ymin),
  ];
  if (left === right || top === bottom) return Buffer.alloc(0);
  const [width, height] = [right - left, bottom - top];
  const command = (id: number, count: number) => varint(id + count * 8);
  const geometry = [
    ...[command(1, 1), zigzag(left), zigzag(top)],
    ...[command(2, 3), zigzag(width), zigzag(0), zigzag(0), zigzag(height), zigzag(-width), zigzag(0)],
    command(7, 1),
  ].flat();
  const feature = [...number(3, 3), ...block(4, geometry)];
  const layer = [
    ...block(1, [...Buffer.from('ground')]),
    ...block(2, feature),
    ...number(5, EXTENT),
    ...number(15, 2),
  ];
  return Buffer.from(block(3, layer));
}

/** An image of one colour. */
export function png([r, g, b]: readonly number[], size = 256): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2], 8);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, Buffer.from([r, g, b] as number[]))]);
  return Buffer.concat([
    Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(size).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Null: not an address of a background. */
export function answerBasemap(url: string): Response | null {
  const file = (body: Buffer, type: string) =>
    new Response(new Uint8Array(body), { headers: { 'content-type': type } });
  const common = { currentVersion: 11.5, capabilities: 'TilesOnly', copyrightText: 'Invented data' };
  if (url === VECTOR_TILES)
    return Response.json({
      ...common,
      name: 'Ground',
      type: 'indexedVector',
      tiles: ['tile/{z}/{y}/{x}.pbf'],
      defaultStyles: 'resources/styles',
      tileInfo: tileInfo(512, 'pbf'),
      initialExtent: WORLD,
      fullExtent: WORLD,
      minScale: 0,
      maxScale: 0,
      minzoom: 0,
      maxzoom: 19,
    });
  if (url === STYLE)
    // No text and no picture in it: neither characters nor sprites are asked for.
    return Response.json({
      version: 8,
      sources: { esri: { type: 'vector', url: '../../' } },
      layers: [
        { id: 'water', type: 'background', paint: { 'background-color': `rgb(${COLORS.water})` } },
        {
          id: 'ground',
          type: 'fill',
          source: 'esri',
          'source-layer': 'ground',
          paint: { 'fill-color': `rgb(${COLORS.ground})`, 'fill-antialias': false },
        },
      ],
    });
  if (url === IMAGE_TILES)
    return Response.json({
      ...common,
      mapName: 'Plain',
      capabilities: 'Map',
      singleFusedMapCache: true,
      tileInfo: tileInfo(256, 'PNG24'),
      spatialReference: MERCATOR,
      initialExtent: WORLD,
      fullExtent: WORLD,
      minScale: 0,
      maxScale: 0,
      units: 'esriMeters',
      layers: [],
      tables: [],
    });
  const [, service, z, y, x] =
    /^(.*)\/tile\/(\d+)\/(\d+)\/(\d+)(?:\.pbf)?$/.exec(url) ?? ([] as (string | undefined)[]);
  if (service === VECTOR_TILES)
    return file(vectorTile(Number(z), Number(y), Number(x)), 'application/x-protobuf');
  if (service === IMAGE_TILES) return file(png(COLORS.plain), 'image/png');
  if (url.startsWith(VECTOR_TILES) || url.startsWith(IMAGE_TILES))
    throw new UnknownRequest(`Not known of a background: ${url}`);
  return null;
}
