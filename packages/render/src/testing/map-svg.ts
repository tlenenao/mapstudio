// The same crosses as mapPdf, in an SVG that tries all that a file from outside must not do: run a script, follow a
// link, ask for something. Without a remote picture, which is refused before.
import { ARM, CROSSES, INSET, LABEL, SHOWN } from './map-pdf.ts';

// `layers`: with the cross of the layer that `mapPdf` shows. A drawing has no layers, thus nothing of the other one.
export function mapSvg({
  width,
  height,
  layers = false,
}: {
  width: number;
  height: number;
  layers?: boolean;
}): string {
  const [right, low] = [width - INSET, height - INSET];
  const places = {
    ...{ topLeft: [INSET, INSET], topRight: [right, INSET] },
    ...{ bottomLeft: [INSET, low], bottomRight: [right, low], center: [width / 2, height / 2] },
    ...(layers && { shown: [width / 2, INSET] }),
  };
  const colours: Record<string, string> = { ...CROSSES, shown: SHOWN };
  const crosses = Object.entries(places).map(
    ([name, [x, y]]) =>
      `<path stroke="${colours[name]}" d="M${Number(x) - ARM} ${y}h${2 * ARM}M${x} ${Number(y) - ARM}v${2 * ARM}"/>`,
  );
  // Without a declared size: that of its frame.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" onload="top.ran = true">
<style>@import url("https://map.example/style.css");</style>
<script>top.ran = true; fetch("https://map.example/script");</script>
<script href="https://map.example/script.js"/>
<foreignObject width="9" height="9"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://map.example/"/></foreignObject>
<g fill="none" stroke-width="${(0.5 * 25.4) / 72}">${crosses.join('')}</g>
<a href="https://map.example/"><text x="${INSET + 5}" y="${INSET + 1}" font-size="4">${LABEL}</text></a>
</svg>`;
}
