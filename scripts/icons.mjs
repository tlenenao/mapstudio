// Writes the pictograms of packages/app/src/icons: those chosen in icons.json, drawn by Lucide, cleaned by cleanSvg.
// Usage: node scripts/icons.mjs. To add one that Lucide does not have, give its `drawing` in icons.json: a list of
// [element, attributes], in the same style (square of 24, lines of 2 with round ends, no colour).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanSvg } from '../packages/core/src/svg/clean.ts';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

// That of every file of Lucide.
const attributes = {
  ...{ viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' },
  ...{ 'stroke-linecap': 'round', 'stroke-linejoin': 'round' },
};
const element = ([tag, given]) => ({ tag, attributes: given, children: [] });

// A small disc becomes its ring and a point, which a line of 1 or more joins, in its own colour. The ring alone would
// keep a pale centre in Chromium, whose lines wider than the ring leave one.
function withoutFill(node) {
  const { fill, ...ring } = node.attributes;
  if (!fill) return [node];
  if (node.tag !== 'circle' || !(ring.r <= 1)) throw new Error('only a small disc can be filled');
  const point = { tag: 'path', attributes: { d: `M${ring.cx} ${ring.cy}h.01` }, children: [] };
  return [{ ...node, attributes: ring }, point];
}

function nodesOf(drawing) {
  const answer = cleanSvg({ tag: 'svg', attributes, children: drawing.map(element) });
  if ('problem' in answer) throw new Error(answer.problem);
  const nodes = answer.drawing.children.flatMap(withoutFill);
  if (nodes.length === 0) throw new Error('nothing is drawn');
  // The page gives the colour.
  if (nodes.some((node) => node.attributes.stroke)) throw new Error('it has a colour');
  return nodes;
}

/** The pictograms of a list, from drawings by id. */
export const iconsOf = (list, drawings) =>
  Object.entries(list)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, { name, keywords, drawing = drawings[id] }]) => {
      try {
        return { id, name, keywords, nodes: nodesOf(drawing ?? []) };
      } catch (error) {
        throw new Error(`${id}: ${error.message}`);
      }
    });

/** What the script writes: contents by path. */
export function filesOf() {
  const lucide = 'node_modules/lucide-static';
  const { version } = JSON.parse(read(`${lucide}/package.json`));
  const icons = iconsOf(
    JSON.parse(read('scripts/icons.json')),
    JSON.parse(read(`${lucide}/icon-nodes.json`)),
  );
  // Inside the data, so that the file that is delivered carries it.
  const notice = `Drawings from lucide-static ${version}, under the following licences.\n\n${read(`${lucide}/LICENSE`)}`;
  const lines = icons.map((icon) => JSON.stringify(icon)).join(',\n');
  return {
    'packages/app/src/icons/data.json': `{"notice":${JSON.stringify(notice)},"icons":[\n${lines}\n]}\n`,
    'packages/app/src/icons/ids.json': `${JSON.stringify(
      icons.map(({ id }) => id),
      null,
      2,
    )}\n`,
  };
}

if (import.meta.main) {
  for (const [path, content] of Object.entries(filesOf())) writeFileSync(join(root, path), content);
}
