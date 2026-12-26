// One page, three files: the PDF to share, the accessible one and the one for a printer.
import assert from 'node:assert/strict';
import { compare, SCALE, wrongInks } from './fidelity.mjs';

// Millimetres. Squares, not pixels: an edge does not fall on the pixels in the same way in two files.
const SIDE = 2;
// The mean colour of each square of a picture, `columns` by `rows`.
function squaresOf({ width, data }, columns, rows) {
  const size = SIDE * SCALE;
  return Array.from({ length: columns * rows }, (_, i) => {
    const sums = [0, 0, 0];
    const start = Math.floor(i / columns) * size * width + (i % columns) * size;
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++)
        for (let channel = 0; channel < 3; channel++)
          sums[channel] += data[(start + y * width + x) * 4 + channel];
    return sums.map((sum) => sum / size ** 2);
  });
}
/**
 * What is drawn, shapes, charts and maps, against the standard file: `pictures`, by name, are those of `pictureOf`.
 * `inked`: the standard file in the inks of the printer, which do not give the same colours back.
 */
export function comparePictures({ standard, inked, accessible, printer }) {
  compareWith(standard, { accessible });
  compareWith(inked, { printer }, true);
}
function compareWith(standard, others, isInked = false) {
  const [columns, rows] = [standard.width, standard.height].map((side) => Math.floor(side / SCALE / SIDE));
  const wanted = squaresOf(standard, columns, rows);
  const rangeOf = (values) => Math.max(...values) - Math.min(...values);
  // Chromium moves the edge of a map by a pixel at most, 0.26 mm: a share of what differs between it and what is around.
  const allowed = (i) => {
    // A grey changes by 17 at most in inks, a bright colour by more.
    const inInks = isInked ? 20 + 0.25 * rangeOf(wanted[i]) : Number.POSITIVE_INFINITY;
    const around = [-1, 0, 1].flatMap((y) => [-1, 0, 1].map((x) => wanted[i + y * columns + x] ?? wanted[i]));
    const gaps = [0, 1, 2].map((channel) => rangeOf(around.map((one) => one[channel])));
    return Math.min(inInks, 3 + 0.25 * Math.max(...gaps));
  };
  for (const [name, picture] of Object.entries(others)) {
    // The sizes of the pages are rounded.
    for (const side of ['width', 'height'])
      assert.ok(Math.abs(picture[side] - standard[side]) <= 1, `${name}: ${side}`);
    const wrong = squaresOf(picture, columns, rows).flatMap((colour, i) => {
      const gap = Math.max(...colour.map((value, channel) => Math.abs(value - wanted[i][channel])));
      if (gap <= 3 || gap <= allowed(i)) return [];
      const [seen, expected] = [colour, wanted[i]].map((one) => one.map(Math.round).join(' '));
      return [`${(i % columns) * SIDE}, ${Math.floor(i / columns) * SIDE} mm: ${seen}, not ${expected}`];
    });
    assert.equal(
      wrong.length,
      0,
      `${name}: ${wrong.length} squares drawn otherwise, the first at ${wrong[0]}`,
    );
  }
}

/**
 * The same texts and figures at the same places, in millimetres of the trimmed page: less than 0.5 from the document,
 * 0.1 at most from the standard file. The same colours too, but for a printer: printer.mjs reads the inks.
 * `files`: what `readPdf` gives, by name: `standard`, `accessible` and `printer`.
 */
export function crossCheck(document, files) {
  const read = Object.entries(files).map(([name, { parts, inks }]) => {
    const { different, worst, places } = compare(document, parts);
    assert.deepEqual(different, [], `${name}: ${different.join('; ')}`);
    const far = Math.max(...Object.values(worst));
    assert.ok(far < 0.5, `${name}: ${far.toFixed(3)} mm from the document`);
    if (name !== 'printer') assert.deepEqual(wrongInks(document, inks), [], `${name}: colours of the texts`);
    return [name, places];
  });
  const [, standard] = read.find(([name]) => name === 'standard');
  assert.ok(standard.length > 0, 'no line');
  const gaps = {};
  for (const [name, places] of read) {
    if (places === standard) continue;
    const distances = places.map((place, i) =>
      Math.max(...['start', 'end', 'baseline'].map((key) => Math.abs(place[key] - standard[i][key]))),
    );
    gaps[name] = Math.max(...distances);
    const { text } = places[distances.indexOf(gaps[name])];
    assert.ok(gaps[name] <= 0.1, `${name}: ${gaps[name].toFixed(3)} mm from the standard, « ${text} »`);
  }
  return { lines: standard.length, gaps };
}
