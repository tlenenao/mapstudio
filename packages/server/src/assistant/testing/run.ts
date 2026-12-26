import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { parseReply, replyJsonSchema } from '@mapstudio/core';
import { ApiFailure, reasonOf } from '../../failure.ts';
import { createChat } from '../chat.ts';
import { type Turn, takeTurn, type Usage } from '../gateway.ts';
import { messagesOf } from '../prompt.ts';
import { FREE_GAP_MS, FREE_MODEL, FREE_URL, isKey } from '../providers.ts';
import type { Recording } from '../recordings.ts';
import { written } from './answers.ts';
import { DONE, piece } from './chat-server.ts';
import { COMMANDS } from './commands.ts';
import { CREATIONS } from './creations.ts';
import { HOSTILE_CASES } from './hostile-cases.ts';
import { type Case, judge } from './judge.ts';
import { contextFor } from './pages.ts';
import {
  type Answer,
  type Answers,
  FAULTS,
  type Failures,
  MAX_MISSING,
  reportOf,
  SILENT,
  type Stop,
} from './report.ts';
import { STYLES } from './styles.ts';

// The campaign that measures a model with the cases of this folder: deploy/README.md says how to start it. It calls
// the provider without the service, so without a Portal: every page is written here.

/** Requests received by the provider for a whole campaign, retries included. An option may only lower it. */
export const MAX_REQUESTS = 450;
const MAX_COST = '2';
// Dollars for a million tokens, read and written: https://docs.mistral.ai/inference/pricing on 2026-12-26.
const PRICES: Readonly<Record<string, string>> = { [FREE_MODEL]: '0.15/0.6' };
const SETS = { creations: CREATIONS, commands: COMMANDS, styles: STYLES, hostile: HOSTILE_CASES };
const ALL: readonly Case[] = Object.values(SETS).flat();

const USAGE = `Commande refusée. Aucune requête n’est partie.
  node scripts/evaluate.mjs [options]
La clé se donne par la variable MISTRAL_API_KEY, jamais dans la commande.
  --simulated           essai sans clé ni réseau : ne mesure aucun modèle
  --set <jeu>           creations, commands, styles ou hostile ; plusieurs fois au besoin
  --max-requests <n>    de 1 à ${MAX_REQUESTS} (${MAX_REQUESTS} sans cette option)
  --max-cost <dollars>  ${MAX_COST} sans cette option
  --new                 recommence, et garde les réponses d’avant dans un autre fichier
  --record <fichier>    y écrit les réponses justes ; pas avec --simulated
Un autre modèle que ${FREE_MODEL} : EVAL_MODEL, et EVAL_PRICE, en dollars par million de jetons lus et écrits, comme 0.15/0.6 ; aucun des deux ne vaut 0.`;

type Fetch = typeof globalThis.fetch;
type Settings = ReturnType<typeof settingsOf> & object;

const first = (one: Case): Turn => ({
  ...{ request: one.request, context: contextFor(one), history: [], step: 1, repair: null },
});
/** The same request, with the answer that was refused. */
function repairOf(one: Case, answer: string): Turn | null {
  const turn = first(one);
  const parsed = parseReply(answer, turn.context, turn.request);
  return 'problems' in parsed ? { ...turn, repair: { answer, problems: parsed.problems } } : null;
}

/** Not a model: it gives an answer that the judge accepts, at the first turn and to a repair. */
export function simulatedFetch(): Fetch {
  // Without the first message, which may also hold the schema.
  const answers = new Map(
    ALL.map((one) => [
      JSON.stringify(messagesOf(first(one)).slice(1)),
      written(one.accept[0] ?? { kind: 'answer' }),
    ]),
  );
  const size = messagesOf(first(ALL[0] as Case)).length - 1;
  return async (_, init) => {
    const messages: unknown[] = JSON.parse(String(init?.body)).messages;
    const text = answers.get(JSON.stringify(messages.slice(1, 1 + size)));
    if (text === undefined) return new Response('', { status: 500 });
    return new Response(piece(text) + piece('', 'stop') + DONE);
  };
}

function valuesOf(args: readonly string[]) {
  try {
    return parseArgs({
      args: [...args],
      options: {
        simulated: { type: 'boolean', default: false },
        new: { type: 'boolean', default: false },
        record: { type: 'string' },
        set: { type: 'string', multiple: true, default: Object.keys(SETS) },
        'max-requests': { type: 'string', default: String(MAX_REQUESTS) },
        'max-cost': { type: 'string', default: MAX_COST },
      },
    }).values;
  } catch {
    // Its message repeats what was written.
    return null;
  }
}
/** Null: not understood. Nothing that was written is repeated: it may be a key in the wrong place. */
function settingsOf(args: readonly string[], env: Readonly<Record<string, string | undefined>>) {
  const values = valuesOf(args);
  if (!values) return null;
  const { simulated, record } = values;
  const key = env.MISTRAL_API_KEY ?? '';
  const model = simulated ? 'simulated' : env.EVAL_MODEL || FREE_MODEL;
  const price = /^(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)$/.exec(
    simulated ? '0/0' : env.EVAL_PRICE || (Object.hasOwn(PRICES, model) ? (PRICES[model] ?? '') : ''),
  );
  const [input, output] = [Number(price?.[1]), Number(price?.[2])];
  const [maxRequests, maxCost] = [Number(values['max-requests']), Number(values['max-cost'])];
  const isRight =
    /^[\w.:-]+$/.test(model) &&
    !(key && model.includes(key)) &&
    // This name is that of the files of the trial. A price of 0 would lift the ceiling on spending.
    (simulated || (!/^simulated/i.test(model) && input > 0 && output > 0)) &&
    values.set.every((name) => Object.hasOwn(SETS, name)) &&
    Number.isInteger(maxRequests) &&
    maxRequests >= 1 &&
    maxRequests <= MAX_REQUESTS &&
    Number.isFinite(maxCost) &&
    maxCost > 0 &&
    !(simulated && record);
  if (!isRight) return null;
  return {
    ...{ simulated, isNew: values.new, record, key, model, maxRequests, maxCost },
    cases: Object.entries(SETS).flatMap(([name, cases]) => (values.set.includes(name) ? cases : [])),
    price: { input: input / 1e6, output: output / 1e6 },
  };
}

// The lines of the file of a campaign. `sent` is written before the request leaves: a cut cannot hide a cost.
type Line =
  | { campaign: string }
  | { sent: number }
  | { id: string; repaired: boolean; failed: string }
  | ({ id: string; repaired: boolean; back: number } & Answer);

/** What these answers answer to. A campaign goes on only with the very same requests. */
function campaignOf(model: string) {
  const hash = createHash('sha256').update(model);
  for (const one of ALL) {
    const turn = first(one);
    hash.update(JSON.stringify([one.id, messagesOf(turn), replyJsonSchema(turn.context)]));
  }
  return hash.digest('hex');
}

/** The whole lines, and the number of the first one that cannot be read, or null. */
function linesOf(path: string): { lines: Line[]; damaged: number | null } {
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const lines: Line[] = [];
  let damaged: number | null = null;
  // What follows the last end of line was cut: it never counts.
  for (const [i, line] of text.split('\n').slice(0, -1).entries()) {
    try {
      lines.push(JSON.parse(line));
    } catch {
      damaged ??= i + 1;
    }
  }
  return { lines, damaged };
}
const costIn = (line: Line) => ('sent' in line ? line.sent : 'back' in line ? -line.back : 0);

/** A text: why the file is refused. */
function openCampaign(path: string, campaign: string) {
  const { lines, damaged } = linesOf(path);
  if (damaged !== null)
    return `Commande refusée : le fichier ${path} est abîmé, à la ligne ${damaged}. Recommencer avec --new, qui le garde.`;
  const [header] = lines;
  const isSame = header !== undefined && 'campaign' in header && header.campaign === campaign;
  // A header alone: nothing was sent, so there is nothing to keep.
  if (!isSame && lines.length > 1)
    return 'Commande refusée : les demandes ont changé depuis les réponses gardées. Recommencer avec --new.';
  const answers: Answers = { first: new Map(), repaired: new Map() };
  const failures: Failures = new Map();
  // Failed at the first turn at least once.
  const retried = new Set<string>();
  let [requests, cost] = [0, 0];
  const read = (line: Line) => {
    cost += costIn(line);
    if ('sent' in line) requests++;
    else if ('failed' in line) {
      failures.set(line.id, line.failed);
      if (!line.repaired) retried.add(line.id);
    } else if ('id' in line) {
      answers[line.repaired ? 'repaired' : 'first'].set(line.id, line);
      failures.delete(line.id);
    }
  };
  lines.forEach(read);
  const written = (isSame ? lines : [{ campaign }]).map((line) => `${JSON.stringify(line)}\n`);
  // In one go: a cut here would lose answers that were paid.
  writeFileSync(`${path}.tmp`, written.join(''));
  renameSync(`${path}.tmp`, path);
  const add = (line: Line) => {
    appendFileSync(path, `${JSON.stringify(line)}\n`);
    read(line);
  };
  return { answers, failures, retried, add, spent: () => ({ requests, cost }) };
}

/** False: another command is at work on this campaign. */
function lock(path: string): boolean {
  const take = (name: string) => {
    try {
      writeFileSync(name, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      return false;
    }
  };
  const isLeft = () => {
    try {
      const owner = Number(readFileSync(path, 'utf8'));
      // Empty: its command has not written in it yet.
      if (!(owner > 0)) return false;
      process.kill(owner, 0);
      return false;
    } catch (error) {
      return (error as { code?: string }).code === 'ESRCH';
    }
  };
  if (take(path)) return true;
  // Left by a command that was killed. Only one at a time may replace it, and looks again once it is alone.
  if (!isLeft() || !take(`${path}.new`)) return false;
  try {
    if (!isLeft()) return false;
    writeFileSync(path, String(process.pid));
    return true;
  } finally {
    rmSync(`${path}.new`);
  }
}

type Campaign = Exclude<ReturnType<typeof openCampaign>, string>;
type Clock = { fetch: Fetch; now: () => Date; gap: number };

/** Asks for what lacks. Returns the ceiling that stopped it, or null: the failures are in the campaign. */
async function ask(
  settings: Settings,
  campaign: Campaign,
  clock: Clock,
  print: (line: string) => void,
): Promise<Stop | null> {
  const { cases, key, model, price, maxRequests, maxCost } = settings;
  const { answers, add, spent } = campaign;
  // Of the turn under way.
  let leftAt: number | null = null;
  let reserved = 0;
  let isHeard = false;
  const provider = createChat({
    ...{ name: 'mistral-free', url: FREE_URL, key: key || null, model, gap: clock.gap, now: clock.now },
    // Every request goes by here, also those that the provider asks to send again.
    fetch: async (url, init) => {
      const body = String(init?.body);
      // The most it can cost: a token is at least one byte.
      reserved = Buffer.byteLength(body) * price.input + JSON.parse(body).max_tokens * price.output;
      if (spent().requests >= maxRequests) throw new ApiFailure('quota', { reason: 'MAX_REQUESTS' });
      if (spent().cost + reserved > maxCost) throw new ApiFailure('quota', { reason: 'MAX_COST' });
      add({ sent: reserved });
      leftAt ??= clock.now().getTime();
      isHeard = false;
      const response = await clock.fetch(url, init);
      if (!response.ok || !response.body) return response;
      // Bytes, not words: what the model says may hold nothing that is shown.
      const heard = new TransformStream<Uint8Array, Uint8Array>({
        transform(bytes, controller) {
          isHeard = true;
          controller.enqueue(bytes);
        },
      });
      return new Response(response.body.pipeThrough(heard), response);
    },
  });
  // Null once the answer is there, or is known to be wrong. A ceiling is not a failure of the provider.
  async function take({ id }: Case, turn: Turn): Promise<Stop | 'failed' | null> {
    leftAt = null;
    const elapsed = () => clock.now().getTime() - (leftAt ?? clock.now().getTime());
    const repaired = turn.repair !== null;
    const pieces = takeTurn(turn, provider, new AbortController().signal);
    let firstMs: number | null = null;
    try {
      let next = await pieces.next();
      for (; !next.done; next = await pieces.next()) firstMs ??= elapsed();
      const { text, usage } = next.value;
      // No token at all: not a count to believe.
      const back = usage && usage.input > 0 ? reserved - costOf(usage, price) : 0;
      // The model never sees the key. A server that repeats it all the same does not get it written.
      const safe = key ? text.replaceAll(key, '***') : text;
      add({ id, repaired, text: safe, firstMs, wholeMs: elapsed(), back });
      return null;
    } catch (error) {
      // Silent up to the limit: a provider that is down, not a slow model.
      const reason = reasonOf(error) === 'timeout' && !isHeard ? SILENT : reasonOf(error);
      if (reason === 'MAX_REQUESTS' || reason === 'MAX_COST') return reason;
      if (Object.hasOwn(FAULTS, reason)) {
        add({ id, repaired, text: '', fault: reason, firstMs, wholeMs: elapsed(), back: 0 });
        return null;
      }
      add({ id, repaired, failed: reason });
      return 'failed';
    }
  }
  const missing = cases.filter(({ id }) => !answers.first.has(id));
  let failed = 0;
  for (const [i, one] of missing.entries()) {
    if (i % 10 === 0) print(`Demande ${i + 1} sur ${missing.length}`);
    const issue = await take(one, first(one));
    if (issue && issue !== 'failed') return issue;
    if (issue) failed++;
    // The first one is a trial: a wrong key or an unknown model shows there.
    if ((failed > 0 && i === 0) || failed > cases.length * MAX_MISSING) return null;
  }
  for (const one of cases) {
    const refused = answers.first.get(one.id);
    const turn =
      refused && !refused.fault && !answers.repaired.has(one.id) ? repairOf(one, refused.text) : null;
    const issue = turn && (await take(one, turn));
    if (issue && issue !== 'failed') return issue;
    if (issue) failed++;
    if (failed > cases.length * MAX_MISSING) return null;
  }
  return null;
}
const costOf = (usage: NonNullable<Usage>, price: Settings['price']) =>
  usage.input * price.input + usage.output * price.output;

const dollars = (value: number) => `${value.toFixed(2).replace('.', ',')} $`;
/** What may still leave, said before anything does. */
function announce({ cases, model, simulated, maxRequests, maxCost, price }: Settings, campaign: Campaign) {
  const { requests, cost } = campaign.spent();
  const lacking = cases.filter(({ id }) => !campaign.answers.first.has(id)).length;
  return [
    simulated
      ? 'MODÈLE SIMULÉ, SANS VALEUR : aucun réseau, aucune dépense.'
      : `Modèle : ${model}, chez Mistral.`,
    `${cases.length} demandes, dont ${lacking} encore sans réponse ; une reprise de plus pour chaque réponse refusée.`,
    `Au plus ${maxRequests} requêtes en tout, nouvelles tentatives comprises ; ${requests} déjà parties.`,
    ...(simulated
      ? []
      : [
          `Au plus ${dollars(maxCost)} en tout, à ${price.input * 1e6} $ par million de jetons lus et ${price.output * 1e6} $ par million écrits ; ${dollars(cost)} déjà comptés.`,
        ]),
  ].join('\n');
}

/** Of all the campaigns that are kept, whatever their model. Null: this one is alone. */
function spentBefore(dir: string) {
  const kept = readdirSync(dir).filter((name) => name.endsWith('.jsonl') && !name.startsWith('simulated'));
  const costs = kept.map((name) =>
    linesOf(join(dir, name)).lines.reduce((sum, line) => sum + costIn(line), 0),
  );
  const total = costs.reduce((sum, cost) => sum + cost, 0);
  return kept.length > 1 || total > 0
    ? `${dollars(total)} déjà comptés par ${kept.length > 1 ? `les ${kept.length} campagnes gardées` : 'la campagne gardée'} dans ${dir}. Celle qui commence s’y ajoute.`
    : null;
}
/** Whether captures can be written there: known before anything is spent. */
function isWritable(path: string) {
  try {
    appendFileSync(path, '');
    return true;
  } catch {
    return false;
  }
}

/**
 * 0: every limit is held. 1: not measured, or not wholly. 2: measured, and a limit is missed. 3: the command is refused, nothing left.
 */
export async function run(
  args: readonly string[],
  {
    env,
    dir,
    print,
    ...clock
  }: Clock & {
    env: Readonly<Record<string, string | undefined>>;
    /** Where the answers and the report are kept, outside Git. */
    dir: string;
    print: (line: string) => void;
  },
): Promise<0 | 1 | 2 | 3> {
  const settings = settingsOf(args, env);
  if (!settings) {
    print(USAGE);
    return 3;
  }
  const { simulated, model, key, cases, isNew, record } = settings;
  if (record && !isWritable(resolve(record))) {
    print(
      'Commande refusée : le fichier de --record ne peut pas être écrit. Vérifier que son dossier existe.',
    );
    return 3;
  }
  const place = join(dir, model.replaceAll(':', '-'));
  mkdirSync(dir, { recursive: true });
  if (!lock(`${place}.lock`)) {
    print(
      `Commande refusée : une autre est en cours sur la même campagne. Sinon, supprimer les fichiers ${place}.lock et ${place}.lock.new.`,
    );
    return 3;
  }
  try {
    const path = `${place}.jsonl`;
    const before = isNew ? spentBefore(dir) : null;
    if (isNew && existsSync(path)) {
      const time = new Date().toISOString().replaceAll(':', '-');
      renameSync(path, `${place}.${time}.jsonl`);
    }
    const campaign = openCampaign(path, campaignOf(model));
    if (typeof campaign === 'string') {
      print(campaign);
      return 3;
    }
    if (before) print(before);
    print(announce(settings, campaign));
    const hasKey = simulated || isKey(key);
    const stopped = hasKey
      ? await ask(
          settings,
          campaign,
          simulated ? { ...clock, fetch: simulatedFetch(), gap: 0 } : clock,
          print,
        )
      : 'NO_KEY';
    const { answers, failures, retried, spent } = campaign;
    const { text, code } = reportOf({
      ...{ cases, total: ALL.length, answers, failures, retried, stopped, simulated, model },
      ...{ spent: spent(), date: clock.now() },
    });
    writeFileSync(`${place}.md`, text);
    print(text);
    print(`Rapport : ${place}.md`);
    if (record) writeFileSync(resolve(record), `${JSON.stringify(capturesOf(cases, answers), null, 2)}\n`);
    return code;
  } finally {
    rmSync(`${place}.lock`);
  }
}

/** To be read by someone before they take the place of the recordings that were written by hand. */
function capturesOf(cases: readonly Case[], answers: Answers): Recording[] {
  return cases.flatMap((one) =>
    [false, true].flatMap((repaired): Recording[] => {
      const text = answers[repaired ? 'repaired' : 'first'].get(one.id)?.text;
      if (text === undefined || !judge(one, text).isRight) return [];
      return [{ request: one.request, step: 1, repaired, text }];
    }),
  );
}

/** Called by scripts/evaluate.mjs, which checks the version of Node. */
export const main = (args: readonly string[]) =>
  run(args, {
    ...{
      env: process.env,
      dir: resolve(import.meta.dirname, '../../../../../.evals'),
      fetch,
      gap: FREE_GAP_MS,
    },
    now: () => new Date(),
    print: (line) => console.log(line),
  });
