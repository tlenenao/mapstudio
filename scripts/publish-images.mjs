// Publishes the images of the running, tested composition, only to packages confirmed private.
// Run by the CI after a push to main. See deploy/README.md.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

// A tar archive without any file.
const EMPTY_TAR = Buffer.alloc(1024);

export async function publish({ services, registry, packagesApi, user, token, tag, fetch, docker }) {
  if (!/^[0-9a-f]{40}$/.test(tag)) throw new Error('the tag must be a full commit SHA');
  const host = registry.split('/')[0];
  const names = services.map((service) => `mapstudio-${service}`);
  const login = () => docker(['login', host, '--username', user, '--password-stdin'], token);

  // 'private' is the only answer that allows a push.
  async function visibility(name) {
    try {
      const response = await fetch(`${packagesApi}/${name}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 404) return 'not found';
      if (response.status !== 200) return `unknown (HTTP ${response.status})`;
      const found = await response.json();
      if (found.name !== name || typeof found.visibility !== 'string') return 'unknown (unexpected answer)';
      // A linked package may inherit the readers of its repository, whatever its own visibility.
      if (found.visibility === 'private' && found.repository && found.repository.private !== true)
        return 'private, but linked to a repository that is not';
      return found.visibility;
    } catch {
      return 'unknown (no clear answer)';
    }
  }

  function create(name) {
    const probe = `${registry}/${name}:probe`;
    try {
      login();
      docker(['import', '-', probe], EMPTY_TAR);
      docker(['push', probe]);
    } catch {
      // The visibility, read next, decides.
    }
  }

  async function run() {
    const before = [];
    for (const name of names) {
      let state = await visibility(name);
      if (state === 'not found') {
        create(name);
        state = await visibility(name);
      }
      before.push({ name, state });
    }
    if (before.some(({ state }) => state !== 'private')) {
      return {
        failed: false,
        lines: [
          'Nothing was published: every package must be confirmed private first. See deploy/README.md.',
          ...before.map(({ name, state }) => `- ${name}: ${state}`),
        ],
      };
    }

    const lines = [];
    let failed = false;
    try {
      login();
      for (const [index, service] of services.entries()) {
        const image = `${registry}/${names[index]}:${tag}`;
        // The image of the tested container, not whatever a local tag points to.
        const id = docker([
          'inspect',
          '--format',
          '{{.Image}}',
          docker(['compose', 'ps', '--quiet', service]),
        ]);
        docker(['tag', id, image]);
        docker(['push', image]);
        lines.push(`- Published ${image}`);
      }
    } catch (error) {
      failed = true;
      lines.push(`- Push failed: ${error.message}`);
    }
    for (const name of names) {
      const state = await visibility(name);
      if (state === 'private') continue;
      failed = true;
      lines.push(`- ${name} is no longer confirmed private after the push: ${state}. Check it now.`);
    }
    return { failed, lines };
  }

  try {
    return await run();
  } finally {
    try {
      docker(['logout', host]);
    } catch {
      // Nothing to protect: the login never happened.
    }
  }
}

if (import.meta.main) {
  const setting = (name) => {
    if (!process.env[name]) throw new Error(`${name} is required`);
    return process.env[name];
  };
  const { failed, lines } = await publish({
    services: ['server', 'render'],
    registry: setting('REGISTRY'),
    packagesApi: setting('PACKAGES_API'),
    user: setting('REGISTRY_USER'),
    token: setting('REGISTRY_TOKEN'),
    tag: setting('IMAGE_TAG'),
    fetch,
    docker: (args, input) =>
      execFileSync('docker', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] }).trim(),
  });
  const report = ['## Images', '', ...lines, ''].join('\n');
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  if (failed) process.exitCode = 1;
}
