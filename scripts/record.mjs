// Records the responses of a portal, one request at a time, anonymously:
//   RECORD_PORTAL_URL=https://gis.example.org node scripts/record.mjs <requests.json> <directory>
// RECORD_HOSTS declares other hosts, such as federated servers, with the names to write instead:
//   RECORD_HOSTS=maps.example.org:6443=server.example,tiles.example.org=tiles.example
// RECORD_ALLOWED_HOSTS lists the public hosts that may stay in a response: www.w3.org,ns.adobe.com
// Only commit recordings whose licence allows it. The synthetic corpus of packages/data is written by:
//   node scripts/record.mjs --synthetic
import { readFileSync } from 'node:fs';
import { recordAll } from '../packages/data/src/testing/recording.ts';
import { RECORDINGS, recordSynthetic } from '../packages/data/src/testing/synthetic.ts';

const [list, dir] = process.argv.slice(2);
const base = process.env.RECORD_PORTAL_URL;
const items = (name) => (process.env[name] ?? '').split(',').filter(Boolean);
function options() {
  const hosts = items('RECORD_HOSTS').map((item) => item.split('='));
  if (hosts.some((pair) => pair.length !== 2 || pair.includes(''))) {
    throw new Error('RECORD_HOSTS: expected <host>=<replacement>, separated by commas');
  }
  return { hosts: Object.fromEntries(hosts), allowed: items('RECORD_ALLOWED_HOSTS') };
}
try {
  if (list === '--synthetic') await recordSynthetic(RECORDINGS);
  else if (base && list && dir) await recordAll(JSON.parse(readFileSync(list, 'utf8')), base, dir, options());
  else {
    console.error('Usage: RECORD_PORTAL_URL=<address> node scripts/record.mjs <requests.json> <directory>');
    process.exitCode = 2;
  }
} catch (error) {
  console.error(error.message); // not the cause, which can name the host
  process.exitCode = 1;
}
