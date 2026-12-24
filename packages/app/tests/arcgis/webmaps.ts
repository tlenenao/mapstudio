// The content of the portal: web maps, backgrounds, their groups, and the search.
import { COLORS, IMAGE_TILES, png, STYLE, VECTOR_TILES } from './basemaps.ts';
import { ADDRESSES, boxOf, layerAt, MERCATOR, SERVER, SERVICE, toDegrees } from './layers.ts';
import { ServiceError, UnknownRequest } from './sql.ts';

const itemId = (n: number) => n.toString(16).padStart(32, '0');
export const WEBMAPS = {
  simple: itemId(0xa1),
  groups: itemId(0xa2),
  /** A blend that the print service does not know. */
  blend: itemId(0xa3),
  cluster: itemId(0xa4),
  forbidden: itemId(0xa5),
  /** Drawn from a field that its layer lost. */
  changed: itemId(0xa6),
  /** One layer comes from a server that no setting names. */
  foreign: itemId(0xa7),
};
export const BASEMAPS = { vector: itemId(0xb1), image: itemId(0xb2) };
export const LAYER_ITEM = itemId(0xc1);
export const GROUPS = { basemaps: itemId(0xd1), maps: itemId(0xd2) };
export const PRINT = {
  sync: `${SERVER}/rest/services/Atlas/Print/GPServer/Export%20Web%20Map`,
  async: `${SERVER}/rest/services/Atlas/PrintLater/GPServer/Export%20Web%20Map`,
};
export const FOREIGN = 'https://maps.elsewhere.example/server/rest/services/Other/FeatureServer/0';
const OWNER = 'cartographer';
const MODIFIED = Date.UTC(2025, 10, 3);

const basemap = {
  vector: {
    title: 'Ground',
    baseMapLayers: [
      {
        id: 'ground',
        title: 'Ground',
        type: 'VectorTileLayer',
        layerType: 'VectorTileLayer',
        itemId: itemId(0xc2),
        styleUrl: STYLE,
        visibility: true,
        opacity: 1,
      },
    ],
  },
  image: {
    title: 'Plain',
    baseMapLayers: [
      {
        id: 'plain',
        title: 'Plain',
        layerType: 'ArcGISTiledMapServiceLayer',
        url: IMAGE_TILES,
        visibility: true,
        opacity: 1,
      },
    ],
  },
};

const layer = (name: keyof typeof ADDRESSES, more: object = {}) => ({
  id: name,
  title: layerAt(ADDRESSES[name]).name,
  url: ADDRESSES[name],
  layerType: 'ArcGISFeatureLayer',
  visibility: true,
  opacity: 1,
  ...more,
});
const BLUES = [
  [239, 243, 255],
  [189, 215, 231],
  [107, 174, 214],
  [33, 113, 181],
];
const breaks = (field: string) => ({
  layerDefinition: {
    drawingInfo: {
      renderer: {
        type: 'classBreaks',
        field,
        classificationMethod: 'esriClassifyManual',
        minValue: 0,
        classBreakInfos: BLUES.map((color, i) => ({
          classMinValue: i * 15,
          classMaxValue: (i + 1) * 15,
          label: `${i * 15} – ${(i + 1) * 15}`,
          symbol: {
            type: 'esriSFS',
            style: 'esriSFSSolid',
            color: [...color, 255],
            outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [255, 255, 255, 255], width: 0.75 },
          },
        })),
      },
    },
  },
});
const cluster = {
  type: 'cluster',
  clusterRadius: 60,
  clusterMinSize: 12,
  clusterMaxSize: 36,
  popupTemplate: null,
  showLabels: false,
};

const LAYERS_OF: Record<keyof typeof WEBMAPS, object[]> = {
  simple: [layer('zones', breaks('ratio')), layer('repairs', { visibility: false })],
  groups: [
    layer('zones', breaks('ratio')),
    {
      id: 'movement',
      title: 'Movement',
      layerType: 'GroupLayer',
      visibility: true,
      opacity: 0.8,
      visibilityMode: 'independent',
      layers: [
        layer('rounds'),
        {
          id: 'places',
          title: 'Places',
          layerType: 'GroupLayer',
          visibility: true,
          layers: [layer('workshops')],
        },
      ],
    },
  ],
  blend: [layer('zones', { blendMode: 'xor' })],
  cluster: [layer('zones'), layer('repairs', { layerDefinition: { featureReduction: cluster } })],
  forbidden: [layer('zones', breaks('ratio')), layer('forbidden')],
  changed: [layer('changed', breaks('old_ratio'))],
  foreign: [layer('zones'), { ...layer('rounds'), id: 'other', title: 'Other', url: FOREIGN }],
};
const document = (operationalLayers: object[], background: object) => ({
  operationalLayers,
  baseMap: background,
  spatialReference: MERCATOR,
  initialState: {
    viewpoint: {
      targetGeometry: {
        ...boxOf(layerAt(ADDRESSES.zones).features.map(({ geometry }) => geometry)),
        spatialReference: MERCATOR,
      },
    },
  },
  authoringApp: 'MapStudio tests',
  authoringAppVersion: '1',
  version: '2.35',
});

export type Item = {
  id: string;
  type: string;
  title: string;
  url: string | null;
  group: string;
  data: object;
};
/** `data` replaces parts of a web map on the vector background. `n`: how many a test added before. */
export const webMapItem = (n: number, title: string, data: object): Item => ({
  id: itemId(0xe00 + n),
  type: 'Web Map',
  title,
  url: null,
  group: GROUPS.maps,
  data: { ...document([], basemap.vector), ...data },
});
const ITEMS: Item[] = [
  ...Object.entries(WEBMAPS).map(([name, id]) => ({
    id,
    type: 'Web Map',
    title: `Synthetic map: ${name}`,
    url: null,
    group: GROUPS.maps,
    data: document(LAYERS_OF[name as keyof typeof WEBMAPS], basemap.vector),
  })),
  ...Object.entries(BASEMAPS).map(([name, id]) => ({
    id,
    type: 'Web Map',
    title: basemap[name as keyof typeof BASEMAPS].title,
    url: null,
    group: GROUPS.basemaps,
    data: document([], basemap[name as keyof typeof BASEMAPS]),
  })),
  {
    id: LAYER_ITEM,
    type: 'Feature Service',
    title: 'Synthetic layers',
    url: SERVICE,
    group: GROUPS.maps,
    data: {},
  },
  {
    id: itemId(0xc2),
    type: 'Vector Tile Service',
    title: 'Ground',
    url: VECTOR_TILES,
    group: '',
    data: {},
  },
];
const box = boxOf(layerAt(ADDRESSES.zones).features.map(({ geometry }) => geometry));
const describe = ({ id, type, title, url }: Item) => ({
  id,
  owner: OWNER,
  created: MODIFIED,
  modified: MODIFIED,
  title,
  type,
  typeKeywords: [],
  description: null,
  snippet: 'Synthetic data',
  tags: ['synthetic'],
  thumbnail: 'thumbnail/preview.png',
  extent: [toDegrees([box.xmin, box.ymin]), toDegrees([box.xmax, box.ymax])],
  spatialReference: '102100',
  accessInformation: 'Invented data',
  licenseInfo: null,
  url,
  access: 'org',
  numViews: 0,
});
const describeGroup = (id: string) => ({
  id,
  title: id === GROUPS.basemaps ? 'Backgrounds' : 'Maps',
  owner: OWNER,
  description: null,
  snippet: null,
  tags: [],
  thumbnail: null,
  created: MODIFIED,
  modified: MODIFIED,
  access: 'org',
});

type Test = (item: Record<string, string>) => boolean;
const TOKEN =
  /\s*(?:([()])|(AND|OR)(?![^\s()])|(-?)(?:(\w+):)?(?:"((?:[^"\\]|\\.)*)"|([\p{L}\p{N}][\p{L}\p{N}_.-]*\*?)(?![^\s()])))/uy;
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** Whole words side by side; `start`: the last one may go on. */
function hasWords(title: string, value: string, start: boolean): boolean {
  const [own, wanted] = [wordsOf(title), wordsOf(value)];
  const same = (word: string | undefined, i: number, at: number) =>
    start && i === wanted.length - 1 ? !!own[at + i]?.startsWith(word ?? '') : own[at + i] === word;
  return wanted.length > 0 && own.some((_, at) => wanted.every((word, i) => same(word, i, at)));
}
/**
 * The documented syntax: words, phrases in quotes, `*` at the end of a word, AND written or not, `-`, parentheses.
 * OR only alone in parentheses. Anything else is refused.
 * ASSUMPTION: without a field, the title only. The real one also looks elsewhere, and for `fires` finds `fire`.
 */
export function matches(
  query: string,
): (found: { type: string; title: string; id: string; group: string }) => boolean {
  const fail = () => new UnknownRequest(`Search not understood: ${query}`);
  const text = query.trim();
  TOKEN.lastIndex = 0;
  function read(inside: boolean): Test {
    const tests: Test[] = [];
    const joins = new Set<string>();
    // Written, and waiting for what it joins.
    let join: string | undefined;
    const add = (test: Test) => {
      if (tests.length > 0) joins.add(join ?? 'AND');
      join = undefined;
      tests.push(test);
    };
    for (;;) {
      const ended = TOKEN.lastIndex === text.length;
      const [, bracket, operator, minus, key = 'title', phrase, bare] =
        (ended ? null : TOKEN.exec(text)) ?? [];
      if (ended || bracket === ')') {
        if (ended === inside || join || (inside && tests.length === 0)) throw fail();
        break;
      }
      if (bracket) add(read(true));
      else if (operator) {
        if (join || tests.length === 0) throw fail();
        join = operator;
      } else {
        const value = phrase?.replace(/\\(.)/g, '$1') ?? bare;
        if (
          value === undefined ||
          !['title', 'type', 'id', 'group', 'owner'].includes(key) ||
          /^(?:and|or|not)$/i.test(bare ?? '')
        )
          throw fail();
        add((item) => {
          const own = item[key] ?? '';
          const found =
            key === 'title'
              ? hasWords(own, value, !!bare?.endsWith('*'))
              : own.toLowerCase() === value.toLowerCase();
          return found !== (minus === '-');
        });
      }
    }
    if (joins.has('OR') && (!inside || joins.size > 1)) throw fail();
    return (item) => (joins.has('OR') ? tests.some((test) => test(item)) : tests.every((test) => test(item)));
  }
  const test = read(false);
  return (item) => test({ ...item, owner: OWNER });
}
function search(params: Record<string, string>, found: Item[]) {
  for (const [name, value] of Object.entries(params))
    if (
      value !== '' &&
      !['f', 'q', 'num', 'start', 'sortField', 'sortOrder', 'culture', 'bbox'].includes(name)
    )
      throw new UnknownRequest(`Parameter of a search not known: ${name}=${value}`);
  const { q = '', sortField = '', sortOrder } = params;
  const [start, num] = [Number(params.start || 1), Math.min(100, Number(params.num || 10))];
  // ASSUMPTION: `name`, which the SDK sends for a group, gives the order of the titles.
  const byTitle = sortField === 'title' || sortField === 'name';
  if (!byTitle && !['', 'modified', 'relevance'].includes(sortField))
    throw new UnknownRequest(`Order of a search not known: ${sortField}`);
  let results = found.filter(matches(q));
  if (byTitle)
    results = results.toSorted((a, b) => a.title.localeCompare(b.title) * (sortOrder === 'desc' ? -1 : 1));
  const page = results.slice(start - 1, start - 1 + num);
  const nextStart = start - 1 + num < results.length ? start + num : -1;
  return { query: q, total: results.length, start, num: page.length, nextStart, results: page };
}

/** `path`: after `/sharing/rest`. */
export function answerPortal(
  path: string,
  params: Record<string, string>,
  username: string,
  added: readonly Item[] = [],
): Response {
  const items = [...ITEMS, ...added];
  const user = {
    username,
    fullName: 'Test Person',
    role: 'org_user',
    privileges: ['portal:user:viewOrgItems', 'portal:user:viewOrgGroups'],
    culture: 'fr',
    units: 'metric',
    groups: Object.values(GROUPS).map(describeGroup),
  };
  if (path === '/portals/self')
    return Response.json({
      id: '0123456789ABCDEF',
      name: 'Synthetic portal',
      isPortal: true,
      portalMode: 'singletenant',
      portalHostname: 'portal.example/portal',
      currentVersion: '2025.1',
      allSSL: true,
      supportsOAuth: true,
      access: 'private',
      culture: 'fr',
      units: 'metric',
      defaultBasemap: { ...basemap.image, id: BASEMAPS.image },
      defaultVectorBasemap: { ...basemap.vector, id: BASEMAPS.vector },
      useVectorBasemaps: true,
      basemapGalleryGroupQuery: `id:${GROUPS.basemaps}`,
      vectorBasemapGalleryGroupQuery: `id:${GROUPS.basemaps}`,
      authorizedCrossOriginDomains: [],
      helperServices: { printTask: { url: PRINT.sync } },
      user,
    });
  if (path === '/community/self') return Response.json(user);
  if (path === '/community/groups') {
    const groups = Object.values(GROUPS).map((id) => ({ ...describeGroup(id), type: '', group: '' }));
    return Response.json(search(params, groups as never));
  }
  if (path === '/search') {
    const answer = search(params, items);
    return Response.json({ ...answer, results: answer.results.map(describe) });
  }
  const [, group, members] = /^\/(?:community|content)\/groups\/(\w+)(\/search)?$/.exec(path) ?? [];
  if (group && Object.values(GROUPS).includes(group)) {
    if (!members) return Response.json(describeGroup(group));
    const answer = search(
      params,
      items.filter((item) => item.group === group),
    );
    return Response.json({ ...answer, results: answer.results.map(describe) });
  }
  const [, id, part] =
    /^\/content\/items\/(\w+)(\/data|\/info\/thumbnail\/preview\.png|\/resources\/.+)?$/.exec(path) ?? [];
  if (id) {
    const item = items.find((known) => known.id === id);
    // As the real one does for an item that is gone, or never was.
    if (!item) throw new ServiceError(400, 'Item does not exist or is inaccessible.');
    // ASSUMPTION: the SDK looks here for a style, before that of the service.
    if (part?.startsWith('/resources/'))
      throw new ServiceError(400, 'Resource does not exist or is inaccessible.');
    if (part === '/data') return Response.json(item.data);
    if (part)
      return new Response(new Uint8Array(png(COLORS.ground, 100)), {
        headers: { 'content-type': 'image/png' },
      });
    return Response.json(describe(item));
  }
  throw new UnknownRequest(`Not known of the portal: ${path}`);
}
