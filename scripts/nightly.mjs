// Checks that a real ArcGIS server still answers with the shapes of the recordings of packages/data.
// Run by .github/workflows/nightly.yml. Two secrets describe the server, whose name must stay private:
//   NIGHTLY_PORTAL_URL: https://gis.example.org
//   NIGHTLY_REQUESTS: a list like packages/data/requests.json, on one line. `name` is the name, in that
//     file, of the request whose recording the answer must resemble. GET only, layers of map services only:
//     [{"name":"layer","path":"/server/rest/services/Example/MapServer/0","params":{"f":"json"}}]
// A query needs resultRecordCount or outStatistics, to stay small. No token: the check is anonymous.
// Three choices would fail every night, because the recordings differ:
//   - `distinct` with a numeric column: ours are all texts, whose descriptor has a length;
//   - a layer whose spatial reference is a WKT: ours is a number, `wkid`;
//   - a table, which has neither geometry nor extent.
//
// Logs, summaries and issues are public. They only get the names of our recordings, paths and types found
// in our recordings, and status codes: never a text of the server, nor the message of an error, which can
// quote its host.
import { appendFileSync } from 'node:fs';
import {
  buildRequest,
  isSecretParam,
  parseRequests,
  replayFetch,
} from '../packages/data/src/testing/recording.ts';
import { RECORDINGS, requests } from '../packages/data/src/testing/synthetic.ts';

const kind = (value) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

/** What all the values have in common. Null, for anything, when their types differ. */
function common(values) {
  const known = values.filter((value) => value !== null);
  const [first = null] = known;
  if (known.some((value) => kind(value) !== kind(first))) return null;
  if (kind(first) === 'array') return known.flat();
  if (kind(first) !== 'object') return first;
  const keys = Object.keys(first).filter((key) => known.every((value) => Object.hasOwn(value, key)));
  return Object.fromEntries(keys.map((key) => [key, common(known.map((value) => value[key]))]));
}

/**
 * The paths of `recorded` that are missing from `live` or have another type there. Not compared: values,
 * additional properties, the type of what was recorded as null, and the items of a list recorded empty.
 */
export function compareShape(recorded, live, path = '') {
  if (recorded === null) return [];
  if (kind(recorded) !== kind(live)) return [path || '(root)'];
  if (Array.isArray(recorded)) {
    if (recorded.length > 0 && live.length === 0) return [`${path}[]`];
    const item = common(recorded);
    return [...new Set(live.flatMap((value) => compareShape(item, value, `${path}[]`)))];
  }
  if (typeof recorded !== 'object') return [];
  return Object.keys(recorded).flatMap((key) => {
    const inner = path ? `${path}.${key}` : key;
    return Object.hasOwn(live, key) ? compareShape(recorded[key], live[key], inner) : [inner];
  });
}

/**
 * Like compareShape, for the answer to a query. The two servers have different columns, so aliases and
 * attributes are not compared by name. Instead, each value must have the JSON type recorded for the ArcGIS
 * type of its column, if there is one. A column that has a recorded name, such as a statistic, must also
 * have the recorded ArcGIS type.
 */
export function compareTable(recorded, live) {
  if (!Array.isArray(recorded.features)) return compareShape(recorded, live);
  const features = recorded.features.map((feature) => ({ ...feature, attributes: {} }));
  const paths = compareShape({ ...recorded, fieldAliases: {}, features }, live);
  if (!Array.isArray(live?.fields) || !Array.isArray(live.features)) return paths;

  const columns = new Map(recorded.fields.map(({ name, type }) => [name, type]));
  const valueTypes = new Map();
  for (const { attributes } of recorded.features) {
    for (const [name, value] of Object.entries(attributes)) {
      if (value !== null) valueTypes.set(columns.get(name), typeof value);
    }
  }
  const rows = live.features.map((feature) => feature?.attributes).filter((row) => kind(row) === 'object');
  for (const { name, type } of live.fields.filter((field) => kind(field) === 'object')) {
    if (columns.has(name) && columns.get(name) !== type) paths.push('fields[].type');
    const expected = valueTypes.get(type);
    // Here `type` is one of ours: it can be printed.
    if (expected && rows.some((row) => row[name] !== null && typeof row[name] !== expected)) {
      paths.push(`features[].attributes (${type})`);
    }
  }
  return [...new Set(paths)];
}

// Neither another host, nor an operation that could write. The print task creates a file on its server.
const READ_ONLY = /^(?:\/[^/\\?#]+)+\/MapServer\/\d+(?:\/query)?$/;

function plan(base, text) {
  const specs = parseRequests(text);
  if (specs.length === 0 || specs.length > 10) throw new Error('between 1 and 10 requests');
  return specs.map((spec) => {
    const model = requests.find(({ name }) => name === spec.name);
    if (!model || ![model, spec].every(({ path }) => READ_ONLY.test(path)) || spec.method === 'POST') {
      throw new Error('not a known, read-only request');
    }
    const params = spec.params ?? {};
    if (Object.keys(params).some((name) => isSecretParam({ name }))) throw new Error('not anonymous');
    if (spec.path.endsWith('/query') && !params.resultRecordCount && !params.outStatistics) {
      throw new Error('a query without a limit');
    }
    return { model, request: buildRequest(spec, base) };
  });
}

const changed = (details) => ({ state: 'changed', details });
const unavailable = (details) => ({ state: 'unavailable', details });

const MAX_BYTES = 5 << 20;

/** The JSON of an answer as `live`, or what prevented reading it. */
async function ask(request) {
  let status;
  const chunks = [];
  try {
    const response = await fetch(request, {
      headers: { 'user-agent': 'mapstudio-nightly' },
      redirect: 'manual', // it could lead to another host
      signal: AbortSignal.timeout(15_000),
    });
    status = response.status;
    let size = 0;
    for await (const chunk of response.body ?? []) {
      size += chunk.length;
      if (size > MAX_BYTES) return changed('too large');
      chunks.push(chunk);
    }
  } catch {
    return unavailable('no answer');
  }
  if (status !== 200) return (status >= 500 || status === 429 ? unavailable : changed)(`HTTP ${status}`);
  try {
    return { live: JSON.parse(new TextDecoder().decode(Buffer.concat(chunks))) };
  } catch {
    return changed('not JSON');
  }
}

async function check({ model, request }) {
  const recorded = await (
    await replayFetch(RECORDINGS)(buildRequest(model, 'https://portal.example'))
  ).json();
  const isUnexpected = ({ live }) =>
    live?.error && (!recorded.error || live.error.code !== recorded.error.code);
  let answer = await ask(request);
  if (isUnexpected(answer)) answer = await ask(request); // it can be passing
  if (answer.state) return answer;
  if (isUnexpected(answer)) {
    // The server answered, so this is a change, even with a code such as 500: a missing service has it too.
    const { code } = answer.live.error;
    const isUsual = Number.isInteger(code) && code >= 0 && code <= 999;
    return changed(`ArcGIS error${isUsual ? ` ${code}` : ', unusual code'}`);
  }
  const paths = compareTable(recorded, answer.live);
  return paths.length > 0 ? changed(paths.join(', ')) : { state: 'same shape' };
}

const TITLE = 'Nightly check: an ArcGIS server no longer answers like the recordings';

/** Opens the issue, or replaces the text of the one that is already open. Returns the HTTP status. */
async function saveIssue(lines) {
  const { GITHUB_API_URL, GITHUB_SERVER_URL, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_TOKEN } = process.env;
  const url = `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/issues`;
  const call = (address, method, body) =>
    fetch(address, {
      method,
      headers: { authorization: `Bearer ${GITHUB_TOKEN}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  // Anyone can open an issue with this title: only the one of the workflow counts.
  const found = await call(`${url}?state=open&per_page=100&creator=github-actions%5Bbot%5D`, 'GET');
  if (!found.ok) return found.status;
  const open = (await found.json()).find(({ title }) => title === TITLE);
  const run = `${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}`;
  const body = `${lines.join('\n')}\n\nLast run with a change: ${run}\n\nThe paths are those of \`packages/data/recordings\`. Close this issue once the cause is fixed.`;
  const saved = await call(open ? `${url}/${open.number}` : url, open ? 'PATCH' : 'POST', {
    title: TITLE,
    body,
  });
  return saved.status;
}

function report(lines) {
  const text = ['## Nightly check', '', ...lines, ''].join('\n');
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}

async function main({ NIGHTLY_PORTAL_URL: base, NIGHTLY_REQUESTS: list }) {
  if (!base || !list) {
    report(['Nothing was checked: the secrets NIGHTLY_PORTAL_URL and NIGHTLY_REQUESTS are not both set.']);
    return 0;
  }
  let planned;
  try {
    planned = plan(base, list);
  } catch {
    report([
      'Nothing was checked: NIGHTLY_PORTAL_URL or NIGHTLY_REQUESTS is not usable. See scripts/nightly.mjs.',
    ]);
    return 1;
  }
  const results = [];
  for (const item of planned) results.push({ name: item.model.name, ...(await check(item)) });
  const lines = results.map(
    ({ name, state, details }, i) => `${i + 1}. ${name}: ${state}${details ? `: ${details}` : ''}`,
  );
  report(lines);
  if (results.every(({ state }) => state === 'unavailable')) {
    // Red, without an issue: otherwise nobody would notice a check that no longer checks anything.
    console.log('::error::The server of the nightly check did not answer any request.');
    return 1;
  }
  if (results.some(({ state }) => state === 'unavailable')) {
    console.log('::warning::The server of the nightly check did not answer every request.');
  }
  if (!results.some(({ state }) => state === 'changed')) return 0;
  const status = await saveIssue(lines).catch(() => 0);
  if (status < 200 || status > 299)
    report([`The issue was not saved (${status ? `HTTP ${status}` : 'no answer'}).`]);
  return 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.env).catch(() => {
    report(['The check itself failed.']); // no details: they could quote the server
    return 1;
  });
}
