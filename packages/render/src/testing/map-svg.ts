// The same crosses as mapPdf, in an SVG that tries all that a file from outside must not do: run a script, follow a
// link, ask for something.
import { ARM, CROSSES, INSET, LABEL } from './map-pdf.ts';

export function mapSvg({ width, height }: { width: number; height: number }): string {
  const [right, low] = [width - INSET, height - INSET];
  const places = {
    ...{ topLeft: [INSET, INSET], topRight: [right, INSET] },
    ...{ bottomLeft: [INSET, low], bottomRight: [right, low], center: [width / 2, height / 2] },
  };
  const crosses = Object.entries(places).map(
    ([name, [x, y]]) =>
      `<path stroke="${CROSSES[name as keyof typeof CROSSES]}" d="M${Number(x) - ARM} ${y}h${2 * ARM}M${x} ${Number(y) - ARM}v${2 * ARM}"/>`,
  );
  // Without a declared size: that of its frame.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" onload="top.ran = true">
<style>@import url("https://map.example/style.css");</style>
<script>top.ran = true; fetch("https://map.example/script");</script>
<script href="https://map.example/script.js"/>
<image width="9" height="9" href="https://map.example/tile.png"/>
<foreignObject width="9" height="9"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://map.example/"/></foreignObject>
<g fill="none" stroke-width="${(0.5 * 25.4) / 72}">${crosses.join('')}</g>
<a href="https://map.example/"><text x="${INSET + 5}" y="${INSET + 1}" font-size="4">${LABEL}</text></a>
</svg>`;
}
