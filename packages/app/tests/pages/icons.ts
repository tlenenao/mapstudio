import { loadIcon } from '../../src/icons/icons.ts';
import { ICON_IDS } from '../../src/icons/ids.ts';

/** The ids of the pictograms that a line of 2 takes out of their square of 24. */
async function outside(): Promise<string[]> {
  const svg = document.body.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
  const found: string[] = [];
  for (const id of ICON_IDS) {
    const { nodes } = (await loadIcon(id)) ?? { nodes: [] };
    const group = svg.appendChild(document.createElementNS(svg.namespaceURI, 'g') as SVGGElement);
    for (const { tag, attributes } of nodes) {
      const element = group.appendChild(document.createElementNS(svg.namespaceURI, tag));
      for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, `${value}`);
    }
    // Without the line. A thousandth for the roundings.
    const { x, y, width, height } = group.getBBox();
    if (!(width + height > 0) || Math.min(x, y) < 0.999 || Math.max(x + width, y + height) > 23.001)
      found.push(id);
  }
  return found;
}

const kit = { loadIcon, outside };
export type Kit = typeof kit;
Object.assign(window, { kit });
