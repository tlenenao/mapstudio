import {
  type SvgAttributes,
  type SvgNode,
  type SvgTag,
  svgNodeSchema,
  withinLimits,
} from '../schema/index.ts';

// An element as an XML reader gives it. Comments and processing instructions are not in it.
export type RawNode = {
  tag: string;
  attributes: Readonly<Record<string, string>>;
  children: readonly (RawNode | string)[];
};
export type SvgProblem =
  'script' | 'external' | 'gradient' | 'clip' | 'image' | 'opacity' | 'text' | 'too-complex' | 'not-svg';

const MAX_NODES = 5_000;
// A page holds no more: its own levels, then two for each of these, within the limit of a document.
const MAX_LEVELS = 17;
const MAX_TEXT = 1_000_000;
const MAX_PATH = 200_000;
const MAX_USES = 3;
const MAX_COPIES = 1_000;
// That of the schema.
const MAX_MITER_LIMIT = 100;

class Refusal extends Error {}
const refuse = (problem: SvgProblem): never => {
  throw new Refusal(problem);
};
const find = <T>(table: Readonly<Record<string, T>>, name: string): T | undefined =>
  Object.hasOwn(table, name) ? table[name] : undefined;

const SVG = 'http://www.w3.org/2000/svg';
const DRAWN = ['svg', 'g', 'use', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon'];
// Draw nothing where they stand. What refers to them is refused.
const DEFINITIONS = [
  ...['defs', 'style', 'symbol', 'linearGradient', 'radialGradient', 'pattern'],
  ...['clipPath', 'mask', 'marker', 'filter', 'view'],
];
const DESCRIPTIONS = ['title', 'desc', 'metadata'];
const REFUSED: Record<string, SvgProblem> = {
  script: 'script',
  foreignObject: 'external',
  a: 'external',
  image: 'image',
  text: 'text',
};

// Inherited properties, with what a browser starts from.
const INITIAL = {
  color: 'black',
  fill: 'black',
  'fill-rule': 'nonzero',
  'paint-order': 'normal',
  stroke: 'none',
  'stroke-dasharray': '0',
  'stroke-dashoffset': '0',
  'stroke-linecap': 'butt',
  'stroke-linejoin': 'miter',
  'stroke-miterlimit': '4',
  'stroke-width': '1',
  'fill-opacity': '1',
  'stroke-opacity': '1',
  visibility: 'visible',
};
type State = Record<keyof typeof INITIAL, string>;
const INHERITED = Object.keys(INITIAL) as (keyof State)[];
const GEOMETRY: Record<string, readonly (keyof SvgAttributes)[]> = {
  rect: ['x', 'y', 'width', 'height'],
  circle: ['cx', 'cy', 'r'],
  line: ['x1', 'y1', 'x2', 'y2'],
};
// They change what is seen, and the output cannot say them.
const CLIPS = ['clip-path', 'mask', 'mask-image'];
const REFUSED_PROPERTIES = [
  ...['filter', 'marker', 'marker-start', 'marker-mid', 'marker-end', 'mix-blend-mode', 'vector-effect'],
  ...['transform-origin', 'requiredExtensions', 'systemLanguage'],
];
// The same, but only in a style: the attributes of these names are read, or have no effect.
const STYLE_ONLY = [
  ...[
    'transform',
    'translate',
    'rotate',
    'scale',
    'zoom',
    'offset-path',
    'background',
    'background-color',
    'background-image',
  ],
  ...['d', 'rx', 'ry', ...Object.values(GEOMETRY).flat()],
];
const NEUTRAL = ['none', 'normal', 'auto', 'transparent'];
const ATTRIBUTES = [...Object.keys(INITIAL), ...CLIPS, ...REFUSED_PROPERTIES, 'opacity', 'display'];

// In each of these expressions, a character can be read in one way only: a long text takes no longer than its length.
const NUMBER = String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?`;
const NUMBERS = new RegExp(NUMBER, 'g');
const CHANNEL = new RegExp(`^${NUMBER}%?$`);
const LENGTH = new RegExp(`^(${NUMBER})([a-zA-Z]*)$`);
const UNITS: Record<string, number> = {
  '': 1,
  px: 1,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  pt: 96 / 72,
};

function numbersOf(text: string): number[] {
  if (/[^\s,]/.test(text.replace(NUMBERS, ' '))) refuse('not-svg');
  return (text.match(NUMBERS) ?? []).map(Number);
}
function opaque(value: string): void {
  if (!(Number.parseFloat(value) >= (value.endsWith('%') ? 100 : 1))) refuse('opacity');
}
function lengthOf(text: string): number {
  if (text.endsWith('%')) refuse('too-complex');
  const [, number, unit = ''] = LENGTH.exec(text) ?? refuse('not-svg');
  return Number(number) * (find(UNITS, unit.toLowerCase()) ?? refuse('too-complex'));
}

// The name of a transform, then how many numbers it takes.
const TRANSFORM = /^(?:(?:translate|scale) [12]|rotate [13]|matrix 6|skew[XY] 1)$/;
function transformOf(text: string): string {
  const parts = text.split(')');
  if (parts.pop()?.trim()) refuse('not-svg');
  const written = parts.map((part) => {
    const [before = '', inside = '', ...others] = part.split('(');
    const name = before.trim().replace(/^,/, '').trim();
    const numbers = numbersOf(inside);
    if (others.length > 0 || !TRANSFORM.test(`${name} ${numbers.length}`)) refuse('not-svg');
    const slope = Math.tan(((numbers[0] ?? 0) * Math.PI) / 180);
    if (name === 'skewX') return `matrix(1 0 ${slope} 1 0 0)`;
    if (name === 'skewY') return `matrix(1 ${slope} 0 1 0 0)`;
    return `${name}(${numbers.join(' ')})`;
  });
  return written.join(' ');
}

// The names of CSS, then six digits for each, in the same order. "grey" is read as "gray".
const NAMES = (
  'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet ' +
  'brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan ' +
  'darkblue darkcyan darkgoldenrod darkgray darkgreen darkkhaki darkmagenta darkolivegreen ' +
  'darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkturquoise ' +
  'darkviolet deeppink deepskyblue dimgray dodgerblue firebrick floralwhite forestgreen fuchsia ' +
  'gainsboro ghostwhite gold goldenrod gray green greenyellow honeydew hotpink indianred indigo ' +
  'ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan ' +
  'lightgoldenrodyellow lightgray lightgreen lightpink lightsalmon lightseagreen lightskyblue ' +
  'lightslategray lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine ' +
  'mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen ' +
  'mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy ' +
  'oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise ' +
  'palevioletred papayawhip peachpuff peru pink plum powderblue purple rebeccapurple red rosybrown ' +
  'royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue ' +
  'slategray snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white ' +
  'whitesmoke yellow yellowgreen'
).split(' ');
const VALUES =
  'f0f8fffaebd700ffff7fffd4f0fffff5f5dcffe4c4000000ffebcd0000ff8a2be2a52a2adeb8875f9ea07fff00d2691e' +
  'ff7f506495edfff8dcdc143c00ffff00008b008b8bb8860ba9a9a9006400bdb76b8b008b556b2fff8c009932cc8b0000' +
  'e9967a8fbc8f483d8b2f4f4f00ced19400d3ff149300bfff6969691e90ffb22222fffaf0228b22ff00ffdcdcdcf8f8ff' +
  'ffd700daa520808080008000adff2ff0fff0ff69b4cd5c5c4b0082fffff0f0e68ce6e6fafff0f57cfc00fffacdadd8e6' +
  'f08080e0fffffafad2d3d3d390ee90ffb6c1ffa07a20b2aa87cefa778899b0c4deffffe000ff0032cd32faf0e6ff00ff' +
  '80000066cdaa0000cdba55d39370db3cb3717b68ee00fa9a48d1ccc71585191970f5fffaffe4e1ffe4b5ffdead000080' +
  'fdf5e68080006b8e23ffa500ff4500da70d6eee8aa98fb98afeeeedb7093ffefd5ffdab9cd853fffc0cbdda0ddb0e0e6' +
  '800080663399ff0000bc8f8f4169e18b4513fa8072f4a4602e8b57fff5eea0522dc0c0c087ceeb6a5acd708090fffafa' +
  '00ff7f4682b4d2b48c008080d8bfd8ff634740e0d0ee82eef5deb3fffffff5f5f5ffff009acd32';

// Written "#rrggbb", or "none".
function colorOf(text: string): string {
  const color = text.toLowerCase();
  if (color === 'none' || color === 'transparent') return 'none';
  const named = NAMES.indexOf(color.replace('grey', 'gray')) * 6;
  if (named >= 0) return `#${VALUES.slice(named, named + 6)}`;
  if (/^#(?:[\da-f]{3,4}){1,2}$/.test(color)) {
    const digits = color.slice(1).replace(/./g, color.length < 6 ? '$&$&' : '$&');
    return /^.{6}(?:ff)?$/.test(digits) ? `#${digits.slice(0, 6)}` : refuse('opacity');
  }
  const [, inside = ''] = /^rgba?\(([^()]*)\)$/.exec(color) ?? refuse('too-complex');
  const parts = inside.match(/[^\s,/]+/g) ?? [];
  if (parts.length < 3 || parts.length > 4) refuse('too-complex');
  const values = parts.map((part, i) => {
    const value = CHANNEL.test(part) ? Number.parseFloat(part) : Number.NaN;
    return part.endsWith('%') ? (value / 100) * (i < 3 ? 255 : 1) : value;
  });
  if (!((values[3] ?? 1) >= 1)) refuse('opacity');
  // A value out of range does not make a colour that the schema knows.
  return `#${values
    .slice(0, 3)
    .map((value) => Math.round(value).toString(16).padStart(2, '0'))
    .join('')}`;
}

// Every part after the first starts inside a comment.
const withoutComments = (css: string) =>
  css
    .split('/*')
    .map((part, i) => (i === 0 ? part : part.split('*/').slice(1).join('*/')))
    .join(' ');

function declarationsOf(css: string): Map<string, string> {
  // An escape could hide a name, and a priority would change the order.
  if (/[\\!]/.test(css)) refuse('too-complex');
  const found = new Map<string, string>();
  for (const part of css.split(';')) {
    const [name = '', value = ''] = part.split(':').map((side) => side.trim());
    const property = name.toLowerCase();
    if (value && [...ATTRIBUTES, ...STYLE_ONLY].includes(property)) found.set(property, value);
  }
  return found;
}

// By class, then by property: the last value in the sheet, and its place.
type Rules = Map<string, Map<string, { value: string; place: number }>>;
function rulesOf(css: string): Rules {
  if (css.includes('@import')) refuse('external');
  const rules: Rules = new Map();
  const blocks = withoutComments(css).split('}');
  if (blocks.pop()?.trim()) refuse('too-complex');
  blocks.forEach((block, place) => {
    const [selectors = '', body = '', ...others] = block.split('{');
    if (others.length > 0) refuse('too-complex');
    const declarations = declarationsOf(body);
    for (const selector of selectors.split(',')) {
      const [, name = ''] = /^\.([\w-]+)$/.exec(selector.trim()) ?? refuse('too-complex');
      const rule = rules.get(name) ?? new Map();
      for (const [property, value] of declarations) rule.set(property, { value, place });
      rules.set(name, rule);
      if (rules.size > MAX_NODES) refuse('too-complex');
    }
  });
  return rules;
}

const localName = (tag: string) => tag.slice(tag.lastIndexOf(':') + 1);
// Descriptions, and the elements that editors add for themselves.
function isDescription({ tag, attributes }: RawNode): boolean {
  const name = localName(tag);
  const known = DRAWN.includes(name) || Object.hasOwn(REFUSED, name);
  return DESCRIPTIONS.includes(name) || (name !== tag && !known) || (attributes.xmlns ?? SVG) !== SVG;
}
// Counts what is read, and stops beyond the limits.
function counter(): (node: RawNode, level: number) => void {
  let nodes = 0;
  let text = 0;
  return ({ tag, attributes, children }, level) => {
    text += [tag, ...Object.entries(attributes).flat()].join('').length;
    for (const child of children) if (typeof child === 'string') text += child.length + 1;
    if (++nodes > MAX_NODES || level > MAX_LEVELS || text > MAX_TEXT) refuse('too-complex');
  };
}

// Security first, over the whole file, even what is never drawn. Without recursion: the depth is not known yet.
function inspect(root: RawNode): { ids: Map<string, RawNode>; rules: Rules } {
  const ids = new Map<string, RawNode>();
  const sheets: string[] = [];
  // Drawn by a browser, unlike the elements of editors. Declared by the element itself or before it.
  const prefixes = new Set(['svg']);
  const count = counter();
  const stack: [RawNode, number][] = [[root, 1]];
  for (let item = stack.pop(); item; item = stack.pop()) {
    const [node, level] = item;
    const { tag, attributes, children } = node;
    count(node, level);
    const name = localName(tag);
    if (name === 'script') refuse('script');
    for (const [key, value] of Object.entries(attributes))
      if (key.startsWith('xmlns:') && value === SVG) prefixes.add(localName(key));
    if (name !== tag && prefixes.has(tag.slice(0, -name.length - 1))) refuse('too-complex');
    if (isDescription(node)) continue;
    for (const [key, value] of Object.entries(attributes)) {
      if (localName(key) !== 'href') continue;
      // A browser skips these characters.
      const address = value.replace(/[\s\p{Cc}]/gu, '');
      if (/^javascript:/i.test(address)) refuse('script');
      if (!address.startsWith('#') && name !== 'image') refuse('external');
    }
    const { id, type, media } = attributes;
    if (id && !ids.has(id)) ids.set(id, node);
    if (tag === 'style') {
      if (media || (type && type !== 'text/css')) refuse('too-complex');
      sheets.push(children.filter((child) => typeof child === 'string').join(''));
    }
    for (const child of children.toReversed()) if (typeof child !== 'string') stack.push([child, level + 1]);
  }
  return { ids, rules: rulesOf(sheets.join('\n')) };
}

function clean(root: RawNode): { drawing: SvgNode; ignored: SvgProblem[] } {
  const { ids, rules } = inspect(root);
  if (root.tag !== 'svg' || isDescription(root)) refuse('not-svg');
  const ignored = new Set<SvgProblem>();
  // Again, because each use counts.
  const count = counter();
  let copies = 0;
  let drawn = 0;
  const pathOf = (d: string) => {
    drawn += d.length;
    return drawn > MAX_PATH ? refuse('too-complex') : d;
  };

  const paintOf = (own: string, color: string): string => {
    const value = own === 'currentcolor' ? color : own;
    if (!/^url\(/i.test(value)) return colorOf(value);
    const address = value.slice(4).replace(/^\s*["']?/, '');
    if (!address.startsWith('#')) refuse('external');
    const target = ids.get(address.slice(1).split(/["')\s]/)[0] ?? '');
    return refuse(target?.tag === 'pattern' ? 'too-complex' : 'gradient');
  };

  // Attributes, then classes in the order of the sheet, then the style.
  const propertiesOf = ({ attributes }: RawNode): Map<string, string> => {
    const own = new Map<string, string>();
    for (const [name, value] of Object.entries(attributes)) {
      if (ATTRIBUTES.includes(name)) own.set(name, value.trim());
      if (/^on/i.test(name)) ignored.add('script');
    }
    const classes = new Set((attributes.class ?? '').split(/\s+/));
    const applied = [...classes].flatMap((name) => [...(rules.get(name) ?? [])]);
    for (const [name, { value }] of applied.sort(([, a], [, b]) => a.place - b.place)) own.set(name, value);
    for (const [name, value] of declarationsOf(withoutComments(attributes.style ?? ''))) own.set(name, value);
    for (const [name, value] of own) {
      // A class would copy it to every element.
      if (value.length > 200) refuse('too-complex');
      if (/^(?:|inherit|unset)$/i.test(value)) own.delete(name);
      // An address keeps its capitals.
      else if (!value.includes('#')) own.set(name, value.toLowerCase());
    }
    return own;
  };

  const childrenOf = (node: RawNode, state: State, level: number, uses: number): SvgNode[] =>
    node.children.flatMap((child) => {
      if (typeof child !== 'string') return build(child, state, level + 1, uses) ?? [];
      if (child.trim()) ignored.add('text');
      return [];
    });

  // Null: nothing to see.
  function build(node: RawNode, inherited: State, level: number, uses: number): SvgNode | null {
    count(node, level);
    const { tag, attributes } = node;
    const name = localName(tag);
    const refused = find(REFUSED, name);
    if (refused) refuse(refused);
    if (isDescription(node)) {
      ignored.add('text');
      return null;
    }
    if (DEFINITIONS.includes(name)) return null;
    if (!DRAWN.includes(tag)) refuse('too-complex');

    const get = (key: string) => attributes[key]?.trim() || undefined;
    const isRoot = level === 1;
    const own = propertiesOf(node);
    if (own.get('display') === 'none') return null;
    for (const [key, value] of own) {
      const sizesRoot = isRoot && get('viewBox') && /^(?:width|height)$/.test(key);
      if (sizesRoot || NEUTRAL.includes(value)) continue;
      const isClip = CLIPS.includes(key);
      if (!isClip && !REFUSED_PROPERTIES.includes(key) && !STYLE_ONLY.includes(key)) continue;
      if (/url\(\s*["']?[^"'\s#]/i.test(value)) refuse('external');
      refuse(isClip ? 'clip' : 'too-complex');
    }

    opaque(own.get('opacity') ?? '1');

    const state = { ...inherited };
    for (const key of INHERITED) state[key] = own.get(key) ?? state[key];
    if (state.color === 'currentcolor') state.color = inherited.color;
    if (own.has('stroke-dasharray')) {
      const dashes = state['stroke-dasharray'].replace('none', '0').match(/[^\s,]+/g) ?? [];
      state['stroke-dasharray'] = dashes.map(lengthOf).join(' ');
    }

    const written: SvgAttributes = {};
    // Names and values come from the file: the schema checks them all at the end.
    const write = (key: keyof SvgAttributes, value: string | number) =>
      Object.assign(written, { [key]: value });
    const [fill, stroke] = (['fill', 'stroke'] as const).map((key) => {
      const color = paintOf(state[key], state.color);
      if (own.has(key) || color !== paintOf(inherited[key], inherited.color)) write(key, color);
      return color;
    });
    if (own.has('stroke-width')) write('stroke-width', lengthOf(state['stroke-width']));
    for (const key of ['stroke-linecap', 'stroke-linejoin'] as const)
      if (own.has(key)) write(key, state[key]);
    if (state['stroke-dasharray'] !== inherited['stroke-dasharray'])
      write('stroke-dasharray', state['stroke-dasharray']);
    const transform = transformOf(get('transform') ?? '');
    if (transform) write('transform', transform);

    if (tag === 'svg') {
      const viewBox = get('viewBox');
      // The drawing is laid out by its box: only its proportions count.
      const stretched = viewBox && /none|slice/.test(get('preserveAspectRatio') ?? '');
      if (!isRoot || transform || stretched) refuse('too-complex');
      const side = (key: string, otherwise: number) => {
        const value = get(key) ?? '%';
        return value.endsWith('%') ? otherwise : lengthOf(value);
      };
      // Without a size, that of a browser.
      const box = viewBox ? numbersOf(viewBox) : [0, 0, side('width', 300), side('height', 150)];
      if (box.length !== 4 || !box.slice(2).every((length) => length > 0)) refuse('not-svg');
      write('viewBox', box.join(' '));
    }
    if (tag === 'g' || tag === 'svg')
      return { tag, attributes: written, children: childrenOf(node, state, level, uses) };

    const measure = (key: string) => lengthOf(get(key) ?? '0');
    if (tag === 'use') {
      const id = (get('href') ?? get('xlink:href') ?? '').slice(1);
      const target = ids.get(id) ?? refuse('external');
      if (uses === MAX_USES || ++copies > MAX_COPIES || DEFINITIONS.includes(target.tag))
        refuse('too-complex');
      const [x, y] = [measure('x'), measure('y')];
      if (x !== 0 || y !== 0) write('transform', `${transform} translate(${x} ${y})`.trim());
      const child = build(target, state, level + 1, uses + 1);
      return { tag: 'g', attributes: written, children: child ? [child] : [] };
    }

    // Nothing is drawn inside a shape, but an animation there would change it.
    childrenOf(node, state, level, uses);
    if (state.visibility !== 'visible') return null;

    const shape = (d: string): SvgNode => ({
      tag: 'path',
      attributes: { d: pathOf(d), ...written },
      children: [],
    });
    let result: SvgNode;
    // One radius is worth both.
    const rx = measure(get('rx') ? 'rx' : 'ry');
    const ry = measure(get('ry') ? 'ry' : 'rx');
    if (tag === 'path') result = shape((get('d') ?? '').replace(/\s/g, ' '));
    else if (tag === 'polyline' || tag === 'polygon') {
      const points = numbersOf(get('points') ?? '');
      if (points.length % 2 !== 0) refuse('not-svg');
      // After the first point, a path takes the others as lines.
      result = shape(points.length === 0 ? '' : `M${points.join(' ')}${tag === 'polygon' ? 'Z' : ''}`);
    } else if (tag === 'ellipse') {
      if (!(rx > 0 && ry > 0)) return null;
      const arc = `a${rx} ${ry} 0 0 1`;
      result = shape(`M${measure('cx') + rx} ${measure('cy')}${arc} ${-2 * rx} 0${arc} ${2 * rx} 0Z`);
    } else {
      const [x, y, width, height] = [measure('x'), measure('y'), measure('width'), measure('height')];
      const [a, b] = [Math.min(rx, width / 2), Math.min(ry, height / 2)];
      if (tag === 'rect' && a > 0 && b > 0) {
        const [w, h, arc] = [width - 2 * a, height - 2 * b, `a${a} ${b} 0 0 1`];
        result = shape(
          `M${x + a} ${y}h${w}${arc} ${a} ${b}v${h}${arc} ${-a} ${b}h${-w}${arc} ${-a} ${-b}v${-h}${arc} ${a} ${-b}Z`,
        );
      } else {
        for (const key of GEOMETRY[tag] ?? []) if (get(key)) write(key, measure(key));
        result = { tag: tag as SvgTag, attributes: written, children: [] };
      }
    }

    // Path, polyline or polygon: the only ones with holes and sharp corners.
    const isFree = tag.startsWith('p');
    if (fill !== 'none') opaque(state['fill-opacity']);
    // Written here only, where they show. From the file: the schema checks them.
    if (isFree && fill !== 'none' && state['fill-rule'] !== 'nonzero')
      Object.assign(result.attributes, { 'fill-rule': state['fill-rule'] });
    if (stroke === 'none') return result;
    opaque(state['stroke-opacity']);
    if (fill !== 'none' && state['paint-order'] !== 'normal') refuse('too-complex');
    if (
      state['stroke-dasharray'] !== '0' &&
      (get('pathLength') || Number.parseFloat(state['stroke-dashoffset']) !== 0)
    )
      refuse('too-complex');
    // The corners of a rectangle never reach a limit above 1.42.
    const limit = Number(state['stroke-miterlimit']);
    if ((isFree || !(limit > 1.42)) && state['stroke-linejoin'] === 'miter' && limit !== 4)
      Object.assign(result.attributes, {
        'stroke-miterlimit': limit > MAX_MITER_LIMIT ? refuse('too-complex') : limit,
      });
    return result;
  }

  const drawing = build(root, INITIAL, 1, 0);
  // The last word is the schema's: nothing leaves that a page could not hold.
  if (!drawing || !svgNodeSchema.validate(drawing)) return refuse('not-svg');
  if (!withinLimits(drawing)) refuse('too-complex');
  return { drawing, ignored: [...ignored] };
}

/**
 * Rebuilds a drawing from the elements and attributes that are known. Descriptions and event handlers are left out,
 * which `ignored` tells. Whatever would change what is seen refuses the file: half a drawing is worse than none.
 */
export function cleanSvg(
  root: RawNode,
): { drawing: SvgNode; ignored: SvgProblem[] } | { problem: SvgProblem } {
  try {
    return clean(root);
  } catch (error) {
    if (error instanceof Refusal) return { problem: error.message as SvgProblem };
    throw error;
  }
}
