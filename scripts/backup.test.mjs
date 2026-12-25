import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { gunzipSync, gzipSync } from 'node:zlib';

const deploy = resolve(import.meta.dirname, '../deploy');
const SECRET = 'fake-secret';

// In place of Docker, PostgreSQL and the service: notes each command and what psql is told, and fails on demand.
// scripts/smoke.mjs runs the same scripts on the real ones.
const FAKE = `#!/bin/sh
shift 3 # compose --file <path>
echo "$*" >> "$CALLS"
broken() { case " $BROKEN " in *" $1 "*) return 0 ;; esac; return 1; }
case "$*" in
  *pg_dump*)
    printf 'PGDMP %s' "$CONTENT"
    sleep "\${SLOW:-0}"
    if broken dump; then echo 'service "database" is not running' >&2; exit 1; fi ;;
  *pg_restore*)
    case "$(cat)" in PGDMP*) ;; *) exit 1 ;; esac
    if broken read; then exit 1; fi ;;
  *psql*)
    asked=$(cat)
    echo "$asked" | sed 's/^/sql: /' >> "$CALLS"
    case "$asked" in
      *'create database'*) if broken create; then exit 1; fi ;;
      *'rename to'*) if broken swap; then exit 1; fi ;;
      *gexec*) if broken foreign; then echo 'others 5'; else echo 'definitions 3'; fi ;;
    esac ;;
  *' df '*) echo 'Filesystem 1024-blocks Used Available Capacity Mounted on'; echo "disk 9 9 \${FREE:-99999999} 9% /" ;;
  ps*) if ! broken stopped; then echo 0123abcd; fi ;;
  *' node '*)
    if broken render; then echo '{"status":"down","database":"ok","render":"down"}'; exit 1; fi
    if broken health; then exit 1; fi ;;
esac
`;

let folder;
let root;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'mapstudio-backup-'));
  folder = join(root, 'with a space');
  for (const path of [folder, join(root, 'bin')]) mkdirSync(path);
  writeFileSync(join(root, 'bin/docker'), FAKE, { mode: 0o755 });
  // The wait between two looks at the health of the service.
  writeFileSync(join(root, 'bin/sleep'), '#!/bin/sh\n[ "$1" = 1 ] || exec /bin/sleep "$1"\n', {
    mode: 0o755,
  });
});
afterEach(() => rmSync(root, { recursive: true }));

const environment = (more) => ({
  ...process.env,
  PATH: `${join(root, 'bin')}:${process.env.PATH}`,
  CALLS: join(root, 'calls'),
  CONTENT: 'first',
  BROKEN: '',
  DATABASE_PASSWORD: SECRET,
  ...more,
});
const calls = () => (existsSync(join(root, 'calls')) ? readFileSync(join(root, 'calls'), 'utf8') : '');
function sh(script, args, env, input = '') {
  const { status, stdout, stderr } = spawnSync('sh', [join(deploy, script), ...args], {
    env: environment(env),
    input,
    encoding: 'utf8',
  });
  assert.ok(!`${stdout}${stderr}${calls()}`.includes(SECRET), 'password shown');
  return { status, stdout, stderr };
}
const backup = (env) => sh('backup.sh', [folder], env);
const list = (name) => (existsSync(join(folder, name)) ? readdirSync(join(folder, name)).sort() : []);
const contents = (path) => gunzipSync(readFileSync(path)).toString();
const fill = (name, files) => {
  mkdirSync(join(folder, name), { recursive: true });
  for (const file of files) writeFileSync(join(folder, name, file), 'old');
};
const days = (year, count) =>
  Array.from({ length: count }, (_, i) => new Date(Date.UTC(year, 0, 1 + i)).toISOString().slice(0, 10)).map(
    (day) => `${day}.dump.gz`,
  );

test('writes the file of the day and that of the month, for their owner only', () => {
  const { status, stdout } = backup();
  assert.equal(status, 0);
  const [daily, ...others] = list('daily');
  assert.deepEqual(others, []);
  assert.match(daily, /^\d{4}-\d\d-\d\d\.dump\.gz$/);
  assert.ok(stdout.includes(daily));
  assert.deepEqual(list('monthly'), [`${daily.slice(0, 7)}.dump.gz`]);
  for (const path of [join(folder, 'daily', daily), join(folder, 'monthly', list('monthly')[0])]) {
    assert.equal(contents(path), 'PGDMP first');
    assert.equal(statSync(path).mode & 0o077, 0);
  }
  assert.deepEqual(readdirSync(folder).sort(), ['daily', 'monthly']);
});

test('leaves the delegated tokens out', () => {
  backup();
  assert.match(calls(), /pg_dump .*--exclude-table-data job_grants\b/);
});

test('twice the same day: one file, the second; the month keeps the first', () => {
  backup();
  assert.equal(backup({ CONTENT: 'second' }).status, 0);
  assert.equal(list('daily').length, 1);
  assert.equal(contents(join(folder, 'daily', list('daily')[0])), 'PGDMP second');
  assert.equal(contents(join(folder, 'monthly', list('monthly')[0])), 'PGDMP first');
});

for (const [name, BROKEN] of [
  ['the database is stopped, or is lost on the way', 'dump'],
  ['the file cannot be read again', 'read'],
]) {
  test(`${name}: an error, no new file, the good one kept, nothing purged`, () => {
    const old = days(2001, 40);
    fill('daily', old);
    assert.equal(backup().status, 0);
    const before = list('daily');
    fill('daily', old);
    const { status, stderr } = backup({ BROKEN, CONTENT: 'cut' });
    assert.notEqual(status, 0);
    assert.match(stderr, /^backup: /m);
    assert.deepEqual(list('daily'), [...new Set([...old, ...before])].sort());
    assert.equal(contents(join(folder, 'daily', before.at(-1))), 'PGDMP first');
    assert.deepEqual(readdirSync(folder).sort(), ['daily', 'monthly']);
  });
}

test('keeps 30 days and 12 months, the last ones, and what is not its own', () => {
  const old = days(2001, 35);
  const months = Array.from({ length: 14 }, (_, i) => `20${10 + i}-05.dump.gz`);
  const foreign = ['2001-01-01.dump.gz.txt', 'notes.txt'];
  fill('daily', [...old, ...foreign]);
  fill('monthly', [...months, ...foreign]);
  assert.equal(backup().status, 0);
  const own = (name) => list(name).filter((file) => !foreign.includes(file));
  assert.equal(own('daily').length, 30);
  assert.deepEqual(own('daily').slice(0, 29), old.slice(-29));
  assert.equal(own('monthly').length, 12);
  assert.deepEqual(own('monthly').slice(0, 11), months.slice(-11));
  for (const name of ['daily', 'monthly'])
    for (const file of foreign) assert.ok(list(name).includes(file), file);
});

test('a clock that went back does not make it erase the file it has just written', () => {
  fill('daily', days(2999, 35));
  fill(
    'monthly',
    Array.from({ length: 12 }, (_, i) => `29${10 + i}-05.dump.gz`),
  );
  assert.equal(backup().status, 0);
  assert.equal(list('daily').length, 30);
  assert.equal(contents(join(folder, 'daily', list('daily')[0])), 'PGDMP first');
  assert.equal(contents(join(folder, 'monthly', list('monthly')[0])), 'PGDMP first');
});

test('two at once: the second one stops and spoils nothing', async () => {
  const start = (env) =>
    new Promise((done) => {
      spawn('sh', [join(deploy, 'backup.sh'), folder], { env: environment(env), stdio: 'ignore' }).once(
        'close',
        done,
      );
    });
  const first = start({ SLOW: '2' });
  for (let i = 0; i < 100 && !existsSync(join(folder, '.lock')); i++) await sleep(10);
  const { status, stderr } = backup({ CONTENT: 'second' });
  assert.notEqual(status, 0);
  assert.match(stderr, /\.lock/);
  assert.equal(await first, 0);
  assert.equal(contents(join(folder, 'daily', list('daily')[0])), 'PGDMP first');
  assert.equal(backup({ CONTENT: 'third' }).status, 0);
});

test('refuses a folder that is not there: a disk that is not mounted', () => {
  rmSync(folder, { recursive: true });
  assert.notEqual(backup().status, 0);
  assert.equal(existsSync(folder), false);
});

const good = gzipSync(`PGDMP ${'a row of a table\n'.repeat(500)}`);
const save = (bytes) => {
  const path = join(root, 'a file.dump.gz');
  writeFileSync(path, bytes);
  return path;
};
const altered = Buffer.from(good);
altered[Math.floor(good.length / 2)] ^= 1;

for (const [name, bytes, env] of [
  ['truncated', good.subarray(0, -20)],
  ['altered', altered],
  ['empty', Buffer.alloc(0)],
  ['of another kind', gzipSync('hello')],
  ['refused by PostgreSQL', good, { BROKEN: 'read' }],
  ['of another database', good, { BROKEN: 'foreign' }],
  ['too large for the disk', good, { FREE: '1000' }],
]) {
  test(`replace refuses a file ${name} before it stops or erases anything`, () => {
    const { status, stderr } = sh('restore.sh', ['replace', save(bytes), '--yes'], env);
    assert.notEqual(status, 0);
    assert.match(stderr, /^restore: /m);
    assert.doesNotMatch(calls(), /^stop|rename to|drop database (if exists )?mapstudio(_replaced)?;/m);
    // What it created, and only that.
    assert.equal(/create database/.test(calls()), /drop database if exists mapstudio_check/.test(calls()));
  });
}

test('replace says what it will erase, and wants the name of the database', () => {
  for (const answer of ['', 'yes\n', 'mapstudio2\n']) {
    const { status, stdout } = sh('restore.sh', ['replace', save(good)], {}, answer);
    assert.notEqual(status, 0);
    assert.match(stdout, /erase[\s\S]*definitions 3/);
    assert.doesNotMatch(calls(), /^stop|rename to|mapstudio_replaced;/m);
  }
});

for (const [name, args, answer] of [
  ['the name typed', [], 'mapstudio\n'],
  ['--yes', ['--yes'], ''],
]) {
  test(`replace with ${name}: restores first, then stops, swaps, starts, and erases last`, () => {
    const { status, stdout } = sh('restore.sh', ['replace', save(good), ...args], {}, answer);
    assert.equal(status, 0);
    assert.match(stdout, /erase[\s\S]*definitions 3/);
    const order = [
      /pg_restore/,
      /^stop server$/m,
      /mapstudio_check rename to mapstudio;/,
      /^start server$/m,
      /exec -T server node/,
      /drop database mapstudio_replaced;/,
    ].map((step) => calls().search(step));
    assert.ok(!order.includes(-1), calls());
    assert.deepEqual(
      order,
      [...order].sort((a, b) => a - b),
    );
  });
}

test('replace that cannot swap starts the service again and erases nothing', () => {
  const { status } = sh('restore.sh', ['replace', save(good), '--yes'], { BROKEN: 'swap' });
  assert.notEqual(status, 0);
  assert.match(calls(), /^stop server$[\s\S]*^start server$/m);
  assert.doesNotMatch(calls(), /drop database mapstudio_replaced;/);
});

test('replace keeps the former data when the service does not come back', () => {
  const { status, stderr } = sh('restore.sh', ['replace', save(good), '--yes'], { BROKEN: 'health' });
  assert.notEqual(status, 0);
  assert.match(stderr, /mapstudio_replaced/);
  assert.doesNotMatch(calls(), /drop database mapstudio_replaced;/);
});

test('replace with the renderer down says so, and accuses neither the file nor the image', () => {
  const { status, stderr } = sh('restore.sh', ['replace', save(good), '--yes'], { BROKEN: 'render' });
  assert.notEqual(status, 0);
  assert.match(stderr, /restored and the service reads it, but the renderer is down/);
  assert.doesNotMatch(stderr, /image/);
  assert.doesNotMatch(calls(), /drop database mapstudio_replaced;/);
});

test('replace leaves a service that was stopped as it was: another image may have to start', () => {
  assert.equal(sh('restore.sh', ['replace', save(good), '--yes'], { BROKEN: 'stopped' }).status, 0);
  assert.doesNotMatch(calls(), /^start/m);
});

test('check restores next to the service, says the counts, and touches nothing else', () => {
  const { status, stdout } = sh('restore.sh', ['check', save(good)]);
  assert.equal(status, 0);
  assert.match(stdout, /^definitions 3$/m);
  assert.doesNotMatch(calls(), /^(stop|start)|rename to|mapstudio_replaced/m);
  assert.match(calls(), /drop database if exists mapstudio_check;/);
});

test('leaves alone the database of a restore that runs, or was cut', () => {
  const { status, stderr } = sh('restore.sh', ['check', save(good)], { BROKEN: 'create' });
  assert.notEqual(status, 0);
  assert.match(stderr, /mapstudio_check/);
  assert.doesNotMatch(calls(), /drop database/);
});

test('refuses any other word, and a file that is not there', () => {
  const file = save(good);
  for (const args of [
    [],
    [file],
    ['erase', file],
    ['replace'],
    ['replace', file, 'yes'],
    ['check', file, '--yes'],
    ['replace', `${file}x`],
  ])
    assert.notEqual(sh('restore.sh', args).status, 0, args.join(' '));
  assert.equal(calls(), '');
});
