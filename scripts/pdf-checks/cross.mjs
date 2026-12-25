// One page, three files: the PDF to share, the accessible one and the one for a printer.
import assert from 'node:assert/strict';
import { compare } from './fidelity.mjs';

/**
 * The same texts and figures at the same places, in millimetres of the trimmed page: less than 0.5 from the document,
 * 0.1 at most from the standard file. `files`: the parts that `readPdf` gives, `standard` among them.
 */
export function crossCheck(document, files) {
  const read = Object.entries(files).map(([name, parts]) => {
    const { different, worst, places } = compare(document, parts);
    assert.deepEqual(different, [], `${name}: ${different.join('; ')}`);
    const far = Math.max(...Object.values(worst));
    assert.ok(far < 0.5, `${name}: ${far.toFixed(3)} mm from the document`);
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
