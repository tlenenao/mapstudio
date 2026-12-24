// Records the responses of a portal, one request at a time, anonymously:
//   RECORD_PORTAL_URL=https://gis.example.org node scripts/record.mjs <requests.json> <directory>
// Only commit recordings whose licence allows it. The synthetic corpus of packages/data is written by:
//   node scripts/record.mjs --synthetic
import { readFileSync } from 'node:fs';
import { recordAll } from '../packages/data/src/testing/recording.ts';
import { RECORDINGS, recordSynthetic } from '../packages/data/src/testing/synthetic.ts';

const [list, dir] = process.argv.slice(2);
const base = process.env.RECORD_PORTAL_URL;
try {
  if (list === '--synthetic') await recordSynthetic(RECORDINGS);
  else if (base && list && dir) await recordAll(JSON.parse(readFileSync(list, 'utf8')), base, dir);
  else {
    console.error('Usage: RECORD_PORTAL_URL=<address> node scripts/record.mjs <requests.json> <directory>');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error.message); // not the cause, which can name the host
  process.exitCode = 1;
}
