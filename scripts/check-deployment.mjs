// Checks a deployment from the outside, without a session and without changing anything:
//   node scripts/check-deployment.mjs https://mapstudio.example
import { setTimeout as sleep } from 'node:timers/promises';

const WAY_BACK = `To go back to the former version (deploy/README.md, « Montée de version et retour arrière »):
  1. Stop the service.
  2. Back up the database, in another folder than the backup made before the new version.
  3. With the new image, undo each migration it added.
  4. Start the former image.`;

function originOf(text) {
  const url = URL.parse(text ?? '');
  if (!url || ![url.origin, `${url.origin}/`].includes(text)) return null;
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? url.origin : null;
}

export async function checkDeployment(
  text,
  { seconds = 60, log = console.log, fetch = globalThis.fetch } = {},
) {
  const origin = originOf(text);
  if (!origin) {
    log(
      'Usage: check-deployment.mjs <origin>, such as https://mapstudio.example. http: on this machine only.',
    );
    return false;
  }
  let passed = true;
  // `body` gives what is wrong, or nothing. `wait`: how long to ask again, in seconds.
  const check = async (label, body, wait = 0) => {
    const deadline = Date.now() + wait * 1000;
    const ask = () => body().catch((error) => error.cause?.code ?? error.name);
    let wrong = await ask();
    for (; wrong && Date.now() < deadline; wrong = await ask()) await sleep(1000);
    if (wrong) passed = false;
    log(wrong ? `not ok - ${label}: ${wrong}` : `ok - ${label}`);
  };
  // A redirection is an answer like another: it is not followed.
  const get = (path) =>
    fetch(new URL(path, origin), { redirect: 'manual', signal: AbortSignal.timeout(5000) });

  const health = async () => {
    const response = await get('/health');
    const state = await response.json().catch(() => null);
    const down = ['database', 'render'].filter((name) => state?.[name] !== 'ok');
    if (response.status !== 200 || down.length > 0) return `HTTP ${response.status}, not ok: ${down}`;
  };
  await check('/health', health, seconds);
  let files = [];
  await check('home page', async () => {
    const response = await get('/');
    if (response.status !== 200) return `HTTP ${response.status}`;
    const links = [...(await response.text()).matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="([^"]+)"/g)];
    const urls = links.map(([, link]) => new URL(link.replaceAll('&amp;', '&'), origin));
    files = [...new Set(urls.filter((url) => url.origin === origin).map((url) => url.pathname + url.search))];
    const header = (name) => response.headers.get(name) ?? '';
    if (!header('content-security-policy').includes("default-src 'none'"))
      return 'no content-security-policy';
    if (header('x-content-type-options') !== 'nosniff') return 'no x-content-type-options';
    if (!files.some((file) => /\.js\b/.test(file))) return 'no script of its own';
  });
  for (const file of files)
    await check(file, async () => {
      const { status, headers } = await get(file);
      if (status !== 200) return `HTTP ${status}`;
      // What the service answers to an address it does not know.
      if (headers.get('content-type')?.startsWith('text/html'))
        return 'missing, the home page answers instead';
    });
  await check('/api/settings is closed without a session', async () => {
    const { status } = await get('/api/settings');
    if (status !== 401) return `HTTP ${status}`;
  });
  if (!passed) log(WAY_BACK);
  return passed;
}

if (import.meta.main) process.exitCode = (await checkDeployment(process.argv[2])) ? 0 : 1;
