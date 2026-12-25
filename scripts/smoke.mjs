// Checks a running composition from the outside:
//   docker compose -f deploy/compose.yaml up --detach && node scripts/smoke.mjs
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { checkDeployment } from './check-deployment.mjs';
import { checkImage } from './map-resources.mjs';

const root = resolve(import.meta.dirname, '..');
const healthy = { status: 'ok', database: 'ok', render: 'ok' };
const services = ['server', 'render', 'database'];

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const compose = (...args) => docker('compose', '-f', resolve(root, 'deploy/compose.yaml'), ...args);
const run = (service, ...command) => compose('exec', '-T', service, ...command);
const containers = Object.fromEntries(services.map((name) => [name, compose('ps', '--quiet', name)]));
const origin = `http://${compose('port', 'server', '21000')}`;
const url = `${origin}/health`;
const inspect = (service, format) => docker('inspect', '--format', format, containers[service]);

async function check(label, body) {
  try {
    await body();
  } catch (error) {
    console.log(`not ok - ${label}`);
    throw error;
  }
  console.log(`ok - ${label}`);
}

async function health() {
  const start = performance.now();
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return { code: response.status, body: await response.json(), ms: performance.now() - start };
  } catch (error) {
    return { code: 0, body: String(error.cause ?? error), ms: performance.now() - start };
  }
}

async function waitForHealth(code, body, seconds = 60) {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const last = await health();
    if (last.code === code) {
      assert.deepEqual(last.body, body);
      return;
    }
    assert.ok(
      Date.now() < deadline,
      `no HTTP ${code} within ${seconds} s, last answer: ${JSON.stringify(last)}`,
    );
    await sleep(100);
  }
}

// What the check of a deployment finds: whether all is well, and its lines.
async function deployment() {
  const lines = [];
  const passed = await checkDeployment(origin, { seconds: 0, log: (line) => lines.push(line) });
  console.log(lines.join('\n').replaceAll(/^/gm, '  '));
  return { passed, text: lines.join('\n') };
}

async function assertDown(dependency) {
  const { code, body, ms } = await health();
  assert.deepEqual([code, body], [503, { ...healthy, status: 'down', [dependency]: 'down' }]);
  assert.ok(ms < 3000, `answered in ${Math.round(ms)} ms`);
}

// Runs in the container, prints one word: the result, or the code of the error.
function probe(service, script, timeout = 2000) {
  const result = run(
    service,
    'node',
    '-e',
    `const done = (result) => { console.log(result); process.exit(); };
     const failed = (error) => done(error.code ?? error.name);
     setTimeout(done, ${timeout}, 'timeout');
     ${script}`,
  );
  console.log(`  ${service}: ${script} -> ${result}`);
  return result;
}
const connect = (service, host, port, timeout) =>
  probe(
    service,
    `require('node:net').connect(${port}, '${host}').on('connect', () => done('open')).on('error', failed);`,
    timeout,
  );

// At rest no Chromium runs: this asks the renderer for its health, which prints, and gives the signal to every process
// of Chromium as soon as the page has its own. A good answer serves for a few seconds without printing: asks again
// until a Chromium starts, and leaves alone the one of the healthcheck of Docker, seen once its own request is over:
// the answer would come from before the signal. `then` follows, with `answer`, the promise of the health.
const CHROMIUM = `const { readdirSync, readFileSync } = require('node:fs');
  const chromium = () => readdirSync('/proc').filter(Number).flatMap((pid) => {
    try {
      const args = readFileSync('/proc/' + pid + '/cmdline', 'utf8');
      return args.startsWith('/ms-playwright/') ? [{ pid: Number(pid), args }] : [];
    } catch { return []; } // Already gone.
  });`;
const signalChromium = (signal, then) =>
  probe(
    'render',
    `${CHROMIUM}
     let answer;
     let pending = false;
     let found = false;
     const ask = () => {
       pending = true;
       answer = fetch('http://127.0.0.1:21001/health').then(({ status }) => status);
       answer.then(() => {
         pending = false;
         if (!found) setTimeout(ask, 50);
       }, failed);
     };
     ask();
     const watch = () => {
       const list = chromium();
       if (!pending || !list.some(({ args }) => args.includes('--type=renderer'))) return setImmediate(watch);
       found = true;
       const send = (list) => {
         for (const { pid } of list) try { process.kill(pid, '${signal}'); } catch {} // Gone with its parent.
       };
       send(list);
       ${then}
     };
     watch();`,
    10_000,
  );

const processes = (service) =>
  docker('top', containers[service], '-eo', 'pid,uid,userns,args')
    .split('\n')
    .slice(1)
    .map((line) => {
      const [, uid, userns, ...args] = line.trim().split(/\s+/);
      return { uid: Number(uid), userns, args: args.join(' ') };
    });
function assertNoRoot(list) {
  assert.notEqual(list.length, 0);
  for (const { uid, args } of list) assert.ok(uid > 0, `runs as ${uid}: ${args}`);
}

// Before /health: these must be reported as such even when they also prevent the service from working.
for (const service of services) {
  await check(`${service}: no root process, no capability, seccomp, read-only files`, () => {
    assertNoRoot(processes(service));
    const status = run(service, 'cat', '/proc/1/status');
    assert.match(status, /^CapBnd:\s0+$/m);
    assert.match(status, /^NoNewPrivs:\s1$/m);
    assert.match(status, /^Seccomp:\s2$/m);
    assert.match(run(service, 'sh', '-c', 'touch /var/tmp/probe 2>&1 || true'), /Read-only file system/);
  });
}

await check('/health answers 200', () => waitForHealth(200, healthy));

await check('the service gives the application, with its security policy', async () => {
  const setting = (name) => run('server', 'printenv', name);
  const page = await fetch(origin);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
  assert.ok(page.headers.get('content-security-policy').includes(new URL(setting('PORTAL_URL')).origin));
  const script = /<script[^>]+src="([^"]+)"/.exec(await page.text())?.[1];
  // fetch decodes what it receives: the two texts are the same only if the Brotli is good.
  const [brotli, plain] = await Promise.all(
    ['br', 'identity'].map((encoding) =>
      fetch(new URL(script, origin), { headers: { 'accept-encoding': encoding } }),
    ),
  );
  for (const { headers } of [brotli, plain]) assert.match(headers.get('content-type'), /javascript/);
  assert.equal(brotli.headers.get('content-encoding'), 'br');
  assert.equal(plain.headers.get('content-encoding'), null);
  assert.equal(await brotli.text(), await plain.text());
  const config = await fetch(`${origin}/api/config`);
  assert.deepEqual(await config.json(), {
    portalUrl: setting('PORTAL_URL').replace(/\/+$/, ''),
    clientId: setting('OAUTH_CLIENT_ID'),
  });
});

await check('the check of a deployment passes', async () => {
  assert.equal((await deployment()).passed, true);
});

await check('the renderer reaches the service', () => {
  assert.equal(connect('render', 'server', 21000), 'open');
});
await check('the renderer has no route to the outside', () => {
  // Reserved address (RFC 5737): nobody answers, so only the presence of a route is compared.
  assert.notEqual(connect('server', '192.0.2.1', 443, 500), 'ENETUNREACH');
  assert.equal(connect('render', '192.0.2.1', 443), 'ENETUNREACH');
});
await check('the renderer does not resolve outside names', () => {
  const lookup = `require('node:dns').lookup('example.com', (error) => (error ? failed(error) : done('resolved')));`;
  assert.equal(probe('render', lookup), 'EAI_AGAIN');
});
await check('the renderer has no route to the database', () => {
  const address = inspect('database', '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}');
  assert.equal(connect('server', address, 5432), 'open');
  assert.equal(connect('render', address, 5432), 'ENETUNREACH');
});
await check('the renderer has no route to the host', async () => {
  const listener = createServer().listen(0, '0.0.0.0');
  await new Promise((ready) => listener.once('listening', ready));
  const { port } = listener.address();
  const addresses = Object.values(networkInterfaces())
    .flat()
    .filter(({ family, internal }) => family === 'IPv4' && !internal);
  assert.notEqual(addresses.length, 0);
  for (const { address } of addresses) {
    assert.equal(connect('server', address, port), 'open');
    assert.equal(connect('render', address, port), 'ENETUNREACH');
  }
  listener.close();
});

await check('Chromium runs inside its own sandbox', () => {
  // Frozen while it prints, to be looked at. The next check goes on from there.
  assert.equal(signalChromium('SIGSTOP', `done('frozen');`), 'frozen');
  const list = processes('render');
  assertNoRoot(list);
  const main = list.find(({ args }) => args.startsWith('node '));
  const chromium = list.filter(({ args }) => args.includes('--type='));
  assert.ok(main && chromium.length > 0, JSON.stringify(list));
  assert.ok(list.every(({ args }) => !args.includes('--no-sandbox')));
  assert.ok(
    chromium.some(({ userns }) => /^\d+$/.test(userns) && userns !== main.userns),
    `no Chromium process has its own user namespace: ${JSON.stringify(list)}`,
  );
});
await check('a frozen Chromium is reported, then replaced', async () => {
  await assertDown('render');
  await waitForHealth(200, healthy, 20);
});
await check('a killed Chromium is reported, then replaced', async () => {
  // Until none is left, even one that was being born when the others were listed. The answer comes from the death
  // itself, before the time limit of the health.
  const all = `for (let left; (left = chromium()).length > 0; ) send(left);
       setTimeout(done, 1500, 'late');
       answer.then(done, failed);`;
  assert.equal(signalChromium('SIGKILL', all), '503');
  await waitForHealth(200, healthy, 20);
});
await check('Chromium ends with the process that started it, even one that is killed', () => {
  const script = `${CHROMIUM}
    const start = "import('/app/packages/render/src/chromium.ts').then(({ launch }) => launch()).then(() => console.log('ready'))";
    const parent = require('node:child_process').spawn(process.execPath, ['-e', start], { stdio: ['ignore', 'pipe', 'inherit'] });
    parent.stdout.once('data', () => {
      const started = chromium().map(({ pid }) => pid);
      if (started.length === 0) done('no Chromium');
      parent.kill('SIGKILL');
      const watch = () => chromium().some(({ pid }) => started.includes(pid)) ? setImmediate(watch) : done('killed');
      watch();
    });`;
  assert.equal(probe('render', script, 15_000), 'killed');
});
await check('both images say whether they hold the SDK of the maps', () => {
  for (const service of ['server', 'render'])
    console.log(`  ${service}: ${checkImage(inspect(service, '{{.Image}}'))}`);
});
await check('both images run the Node version of the repository', () => {
  const version = `v${readFileSync(resolve(root, '.nvmrc'), 'utf8').trim()}`;
  for (const service of ['server', 'render']) assert.equal(run(service, 'node', '--version'), version);
});

await check('text advances scale with the font size, without hinting', () => {
  // Hinting rounds the advances at small sizes: line ends then differ from the browsers of users.
  // A web font, like those of the application: Chromium does not hint the installed fonts of this image.
  const script = `import('/app/packages/render/src/chromium.ts')
    .then(({ launch }) => launch())
    .then(async ({ browser }) => {
      const font = require('node:fs').readFileSync('/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf', 'base64');
      const page = await browser.newPage();
      await page.setContent('<span style="font-family: probe; white-space: nowrap">Hamburgefonstiv, 0123456789 to the end of the line</span>');
      const [small, large] = await page.evaluate(async (font) => {
        document.fonts.add(await new FontFace('probe', 'url(data:font/ttf;base64,' + font + ')').load());
        const span = document.querySelector('span');
        return [11, 1100].map((size) => {
          span.style.fontSize = size + 'px';
          return span.getBoundingClientRect().width / size;
        });
      }, font);
      done((small / large).toFixed(4));
    })
    .catch(failed);`;
  const ratio = Number(probe('render', script, 15_000));
  assert.ok(Math.abs(ratio - 1) < 0.001, `small text is ${ratio} times its expected width`);
});

await check('the export engine makes a PDF and a PNG from a test page, and finds its 16 font files', () => {
  // The contract of the page of the application, which draws nothing yet.
  const page = `<body style="margin: 0"><script>
    window.mapstudioRender = ({ title }) => {
      document.body.textContent = title;
      window.mapstudioReady = document.fonts.ready.then(() => undefined);
    };
  </script>`;
  const script = `(async () => {
    const load = (path) => import('/app/packages/' + path + '.ts');
    const names = ['chromium', 'browsers', 'export', 'svg', 'files'];
    const [{ launch }, { createBrowsers }, { exportFile }, { documentToSvg }, { readFonts }] =
      await Promise.all(names.map((name) => load('render/src/' + name)));
    const { computedDocumentSchema, DEFAULT_THEME } = await load('core/src/index');
    const document = computedDocumentSchema.parse({
      version: 1, title: 'MapStudio', language: 'fr', bleed: 0, theme: DEFAULT_THEME, files: [],
      pages: [{ title: 'Page 1', format: 'square', blocks: [] }],
      metadata: { author: '', date: '2025-01-15T10:20:30.000Z', revision: 1, sources: [], dataDate: null },
    });
    const server = require('node:http').createServer((request, response) =>
      response.setHeader('content-type', 'text/html').end(${JSON.stringify(page)}));
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    const browsers = createBrowsers({ launch, appUrl: 'http://127.0.0.1:' + server.address().port });
    const [pdf, png] = await Promise.all(['pdf', 'png'].map((output) => exportFile(browsers, document, output)));
    const fonts = await readFonts();
    if (!documentToSvg(document, fonts).startsWith('<svg')) throw new Error('no SVG');
    const size = [16, 20].map((at) => Buffer.from(png).readUInt32BE(at));
    done([Buffer.from(pdf).toString('latin1', 0, 5), Buffer.from(png).toString('latin1', 1, 4), ...size, fonts.length].join(' '));
  })().catch((error) => done(String(error.cause ?? error)));`;
  assert.equal(probe('render', script, 20_000), '%PDF- PNG 2160 2160 16');
});

await check('Ghostscript converts a page of Chromium to PDF/X-4', () => {
  const print = `import('/app/packages/render/src/chromium.ts')
    .then(({ launch }) => launch())
    .then(async ({ browser }) => {
      const page = await browser.newPage();
      await page.setContent('<p style="opacity: 0.5">MapStudio</p>');
      await page.pdf({ path: '/tmp/page.pdf' });
      done('printed');
    })
    .catch(failed);`;
  assert.equal(probe('render', print, 15_000), 'printed');
  // Bundled with Ghostscript. Not its default profile, to see that the option is obeyed.
  const profile = 'ps_cmyk.icc';
  const intent = `[/_objdef {icc} /type /stream /OBJ pdfmark
    [{icc} << /N 4 >> /PUT pdfmark
    [{icc} (%rom%iccprofiles/${profile}) (r) file /PUT pdfmark
    [{Catalog} << /OutputIntents [<< /Type /OutputIntent /S /GTS_PDFX
      /OutputConditionIdentifier (Custom) /DestOutputProfile {icc} >>] >> /PUT pdfmark
    [/GTS_PDFXVersion (PDF/X-4) /Title (Smoke test) /Trapped /False /DOCINFO pdfmark`;
  const gs = (device, ...args) =>
    run('render', 'sh', '-c', 'gs -q "$@" 2>&1', 'gs', `-sDEVICE=${device}`, ...args);
  // Uncompressed, to be read below.
  const readable = ['-dCompressStreams=false', '-dCompressPages=false', '-dWriteObjStms=false'];
  const color = ['-sColorConversionStrategy=CMYK', `-sOutputICCProfile=${profile}`];
  const output = ['-o', '/tmp/x4.pdf', '-c', intent, '-f', '/tmp/page.pdf'];
  // Ghostscript also exits with 0 after an error, a lost text or an ignored profile.
  assert.equal(gs('pdfwrite', '-dPDFX=4', ...color, ...readable, ...output), '');

  const pdf = run('render', 'cat', '/tmp/x4.pdf');
  assert.match(pdf, /pdfxid:GTS_PDFXVersion='PDF\/X-4'/);
  assert.match(pdf, /\/S\s*\/GTS_PDFX\b/, 'no output intent');
  assert.match(pdf, /\/DestOutputProfile\s+\d+ 0 R/, 'the output intent has no profile');
  assert.match(pdf, /prtrCMYK/, 'no embedded output profile');
  assert.doesNotMatch(pdf, /\/DeviceRGB/);
  assert.match(pdf, /\/ca 0?\.5\b/, 'the transparency was lost');
  // Black for this profile: three inks. The default profile adds black ink.
  assert.match(pdf, /^0\.996 0\.996 0\.996 0 k$/m, 'the output profile was ignored');
  assert.equal(gs('txtwrite', '-o', '-', '/tmp/x4.pdf'), 'MapStudio');
});

// Whatever body does, the stack is left running.
async function whileHalted(halt, service, resume, body) {
  try {
    compose(halt, service);
    await body();
  } finally {
    compose(resume, service);
  }
}
for (const [halt, resume] of [
  ['stop', 'start'],
  ['pause', 'unpause'],
]) {
  for (const dependency of ['database', 'render']) {
    await check(`/health answers 503 after "${halt}" of ${dependency}, 200 after "${resume}"`, async () => {
      await whileHalted(halt, dependency, resume, async () => {
        if (halt === 'stop') assert.equal(inspect(dependency, '{{.State.ExitCode}}'), '0', 'unclean stop');
        await assertDown(dependency);
        if (halt !== 'stop' || dependency !== 'database') return;
        const { passed, text } = await deployment();
        assert.equal(passed, false);
        assert.match(text, /^not ok - \/health: .*database/m);
      });
      await waitForHealth(200, healthy);
    });
  }
}

await check('the service stops cleanly', async () => {
  await whileHalted('stop', 'server', 'start', () => {
    assert.equal(inspect('server', '{{.State.ExitCode}}'), '0');
  });
  await waitForHealth(200, healthy);
});
await check('the service stops by itself while the database is frozen', async () => {
  // The last /health left an idle connection open, which the database can no longer close.
  try {
    await whileHalted('pause', 'database', 'unpause', () => {
      compose('stop', 'server');
      assert.notEqual(inspect('server', '{{.State.ExitCode}}'), '137', 'killed by Docker');
    });
  } finally {
    compose('start', 'server');
  }
  await waitForHealth(200, healthy);
});

// The rows of the present data come back too: the file is written a few seconds before.
await check('a backup is restored: beside the service, then in place of the data', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'mapstudio smoke '));
  const sql = (statement) =>
    run('database', 'psql', '--username', 'mapstudio', '--tuples-only', '--no-align', '--command', statement);
  const script = async (name, ...args) => {
    const start = performance.now();
    const { stdout } = await promisify(execFile)('sh', [resolve(root, 'deploy', name), ...args]);
    console.log(`  ${name} ${args[0]}: ${Math.round(performance.now() - start)} ms`);
    return stdout;
  };
  // One megabyte of any bytes.
  const addImage = (owner) =>
    sql(`insert into assets select gen_random_uuid(), '${owner}', 'image/png', 1, 1, bytes, encode(sha256(bytes), 'hex'), now()
      from (select string_agg(sha256(i::text::bytea), '') as bytes from generate_series(1, 32768) i)`);
  const images = () =>
    sql(`select id, owner, encode(sha256(bytes), 'hex') = sha256, sha256 from assets order by id`);
  const databases = () => sql('select datname from pg_database order by 1').split('\n');
  try {
    addImage('smoke-kept');
    const before = images();
    assert.match(before, /\|smoke-kept\|t\|/);
    await script('backup.sh', folder);
    const file = join(folder, 'daily', readdirSync(join(folder, 'daily'))[0]);

    let over = false;
    const checking = script('restore.sh', 'check', file).finally(() => {
      over = true;
    });
    checking.catch(() => {}); // Seen below, once the loop is over.
    while (!over) {
      assert.equal((await health()).code, 200);
      await sleep(100);
    }
    assert.match(await checking, new RegExp(`^assets ${before.split('\n').length}$`, 'm'));
    assert.ok(!databases().includes('mapstudio_check'));

    sql(`delete from assets where owner = 'smoke-kept'`);
    addImage('smoke-added');
    await script('restore.sh', 'replace', file, '--yes');
    assert.equal(images(), before);
    assert.deepEqual(databases(), ['mapstudio', 'postgres', 'template0', 'template1']);
    await waitForHealth(200, healthy);
  } finally {
    sql(`delete from assets where owner in ('smoke-kept', 'smoke-added')`);
    rmSync(folder, { recursive: true });
  }
});
