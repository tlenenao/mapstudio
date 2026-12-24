import { appendFileSync } from 'node:fs';
import { cpus } from 'node:os';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import type { Timing } from './measure.ts';

const median = (values: readonly number[]) => values.toSorted((a, b) => a - b)[values.length >> 1] as number;
const percent = (share: number) => `${(100 * share).toFixed(1)} %`;

/** The medians, in the summary of the job. `BUDGETS_BLOCKING=1`: one over 120 % of its budget fails the run. */
export default class Report implements Reporter {
  readonly #timings: Timing[] = [];
  readonly #machines = new Set<string>();

  onTestEnd(_test: TestCase, { annotations }: TestResult): void {
    for (const { type, description = '' } of annotations) {
      if (type === 'timing') this.#timings.push(JSON.parse(description));
      if (type === 'machine') this.#machines.add(description);
    }
  }

  async onEnd(): Promise<Pick<FullResult, 'status'> | undefined> {
    const over: string[] = [];
    const rows = [...Map.groupBy(this.#timings, ({ name }) => name)].map(([name, passes]) => {
      const all = (key: keyof Timing['figures']) => passes.map(({ figures }) => figures[key] ?? 0);
      const of = (key: keyof Timing['figures']) => median(all(key));
      const budget = passes[0]?.budget ?? null;
      const rhythm = (rate: number, slow: number) => `${rate.toFixed(1)} images/s, ${percent(slow)}`;
      const [found, each, isOver] =
        budget === null
          ? [
              rhythm(of('perSecond'), of('slowShare')),
              all('slowShare').map(percent),
              // No tolerated share is set yet (ADR-41): told, and never blocking.
              of('slowShare') > of('blankSlowShare'),
            ]
          : [`${Math.round(of('duration'))} ms`, all('duration').map(Math.round), of('duration') > budget];
      if (budget !== null && of('duration') > 1.2 * budget) over.push(name);
      const wanted = budget === null ? rhythm(of('blankPerSecond'), of('blankSlowShare')) : `${budget} ms`;
      const tasks = `${of('longTasks')}, longest ${Math.round(of('longestTask'))} ms`;
      return [name, wanted, found, each.join(', '), tasks, isOver ? 'OVER' : 'ok'];
    });
    const table = [
      ['Scenario', 'Budget, or blank page', 'Median', 'Each pass', 'Tasks over 50 ms', 'Result'],
      Array(6).fill('---'),
      ...rows,
    ];
    const text = [
      [`${cpus().length} × ${cpus()[0]?.model}`, ...this.#machines, 'The page is slowed 4 times.'].join('. '),
      'For the gestures: share of the images of 25 ms or more.',
      '',
      ...table.map((cells) => `| ${cells.join(' | ')} |`),
      '',
    ].join('\n');
    console.log(`\n${text}`);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
    if (over.length === 0 || process.env.BUDGETS_BLOCKING !== '1') return;
    console.log(`Over 120 % of the budget: ${over.join(', ')}`);
    return { status: 'failed' };
  }
}
