// Publishes the images of the running, tested composition, only to packages confirmed private.
// Never creates a package: it could be public for good. Run by the CI after a push to main. See deploy/README.md.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { LABEL, labelOf } from './map-resources.mjs';

// The decision on the rights over the SDK of the maps. An image that holds the SDK goes out only when it is accepted,
// allows the publication on its own line, and leaves no question without an answer.
export const ADR = new URL('../docs/adr/0074-map-sdk-redistribution.md', import.meta.url);
// The rows of its table: question, reason, answer.
export const QUESTIONS = /^\|[^|]+\? \|[^|]*\|([^|]*)\|$/gm;
export function isAccepted(adr) {
  const publication = [...adr.matchAll(/^- \*\*Publication du SDK\*\* : ?(.*)$/gm)];
  const answers = [...adr.matchAll(QUESTIONS)].map(([, answer]) => answer.trim());
  return (
    /^- \*\*Statut\*\* : acceptée(?!\p{L})/mu.test(adr) &&
    publication.length === 1 &&
    publication[0][1] === 'autorisée' &&
    answers.length === 3 &&
    answers.every((answer) => answer !== '' && !/^aucune/i.test(answer))
  );
}

export async function publish({
  services,
  registry,
  packagesApi,
  user,
  token,
  tag,
  sdkAccepted,
  fetch,
  docker,
}) {
  if (!/^[0-9a-f]{40}$/.test(tag)) throw new Error('the tag must be a full commit SHA');
  const names = services.map((service) => `mapstudio-${service}`);

  // 'private' is the only answer that allows a push.
  async function visibility(name) {
    try {
      const response = await fetch(`${packagesApi}/${name}`, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 404) return 'not found, or hidden from this token';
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

  const before = [];
  for (const name of names) before.push({ name, state: await visibility(name) });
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
  const attempted = [];
  let failed = false;
  try {
    // The images of the tested containers, not whatever a local tag points to.
    const images = services.map((service) =>
      docker(['inspect', '--format', '{{.Image}}', docker(['compose', 'ps', '--quiet', service])]),
    );
    // The label comes from the build itself. An image that does not say what it holds is refused as well.
    const labels = images.map((image) => labelOf(image, (...args) => docker(args)));
    if (!sdkAccepted && labels.some((label) => label !== 'absent')) {
      return {
        failed: true,
        lines: [
          'Nothing was published: the right to distribute the SDK of the maps is not established (ADR-74).',
          'Build the images with MAP_RESOURCES=absent.',
          ...names.map((name, i) => `- ${name}: ${LABEL}=${labels[i]}`),
        ],
      };
    }
    // No logout: the token expires with the job.
    docker(['login', registry.split('/')[0], '--username', user, '--password-stdin'], token);
    for (const [index, name] of names.entries()) {
      const image = `${registry}/${name}:${tag}`;
      docker(['tag', images[index], image]);
      const state = await visibility(name);
      if (state !== 'private') {
        lines.push(`- ${name} was not pushed, no longer confirmed private: ${state}. See deploy/README.md.`);
        // An incomplete pair is a failure; nothing published is not.
        failed = attempted.length > 0;
        break;
      }
      attempted.push(name);
      docker(['push', image]);
      lines.push(`- Published ${image}`);
    }
  } catch (error) {
    failed = true;
    lines.push(`- Push failed: ${error.message}`);
  }
  for (const name of attempted) {
    const state = await visibility(name);
    if (state === 'private') continue;
    failed = true;
    lines.push(`- ${name} is no longer confirmed private after the push: ${state}. Check it now.`);
  }
  return { failed, lines };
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
    sdkAccepted: isAccepted(readFileSync(ADR, 'utf8')),
    fetch,
    docker: (args, input) =>
      execFileSync('docker', args, {
        encoding: 'utf8',
        input,
        stdio: ['pipe', 'pipe', 'inherit'],
        // A push that hangs must still leave time for the second check and the summary.
        timeout: 5 * 60_000,
        killSignal: 'SIGKILL',
      }).trim(),
  });
  const report = ['## Images', '', ...lines, ''].join('\n');
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
  if (failed) process.exitCode = 1;
}
