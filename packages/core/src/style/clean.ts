import { withinLimits } from '../schema/common.ts';

// `theme`: one that the drawing was made for and that a print loses, or null.
export type CleanedRenderer =
  | { ok: true; renderer: unknown; theme: string | null }
  | { ok: false; code: 'too-large' | 'not-a-renderer' | 'groups-differ'; path: readonly string[] };

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// For ArcGIS, null and absent are the same, but for a colour. `fromEntries`: a key may be `__proto__`.
function withoutNull(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNull);
  if (!isObject(value)) return value;
  const kept = Object.entries(value).filter(([key, child]) => child !== null || key === 'color');
  return Object.fromEntries(kept.map(([key, child]) => [key, withoutNull(child)]));
}

function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((child, i) => same(child, b[i]));
  if (!isObject(a) || !isObject(b)) return a === b;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
  );
}

// The headings are lost: only the legend of ArcGIS shows them.
function groupsSayTheList({ uniqueValueGroups, uniqueValueInfos, fieldDelimiter }: Json): boolean {
  if (!Array.isArray(uniqueValueGroups) || !Array.isArray(uniqueValueInfos)) return false;
  const separator = typeof fieldDelimiter === 'string' ? fieldDelimiter : ', ';
  const infos = uniqueValueGroups
    .flatMap((group) => (isObject(group) ? listOf(group.classes) : []))
    .flatMap((one) => {
      if (!isObject(one)) return [];
      const { values, ...rest } = one;
      return listOf(values).map((value) => ({ ...rest, value: listOf(value).join(separator) }));
    });
  return same(infos, uniqueValueInfos);
}

const PRINTED_THEMES: unknown[] = ['high-to-low', 'centered-on'];
function lostTheme(authoringInfo: unknown): string | null {
  if (!isObject(authoringInfo)) return null;
  const { univariateTheme, visualVariables } = authoringInfo;
  const themes = [univariateTheme, ...listOf(visualVariables).map((one) => isObject(one) && one.theme)];
  const lost = themes.find((theme) => theme && !PRINTED_THEMES.includes(theme));
  if (!lost) return null;
  return typeof lost === 'string' && /^[a-z-]{1,40}$/.test(lost) ? lost : 'unknown';
}

/**
 * The renderer of a service or of the SDK, without what draws nothing: to call before `rendererSchema`, which then
 * refuses all that is left and unknown. For any JSON: it never throws, and does not change what it is given.
 */
export function cleanRenderer(json: unknown): CleanedRenderer {
  if (!withinLimits(json)) return { ok: false, code: 'too-large', path: [] };
  if (!isObject(json)) return { ok: false, code: 'not-a-renderer', path: [] };
  const { authoringInfo, ...rest } = withoutNull(json) as Json;
  const { uniqueValueGroups, ...renderer } = rest;
  if (uniqueValueGroups !== undefined && !groupsSayTheList(rest))
    return { ok: false, code: 'groups-differ', path: ['uniqueValueGroups'] };
  return { ok: true, renderer, theme: lostTheme(authoringInfo) };
}
