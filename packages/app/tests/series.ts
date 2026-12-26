import type { Series, SeriesItem } from '@mapstudio/core';
import type { BrowserContext } from '@playwright/test';
import { JOB, type Jobs, running } from './jobs.ts';
import type { Portal } from './portal.ts';

export const SERIES = '30000000-0000-4000-8000-000000000001';
/** The infographic of the page `n`. */
export const madeId = (n: number) => `40000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const waiting = (n: number, name: string): SeriesItem => ({
  ...{ n, name, state: 'waiting', definition: null, failure: null, problems: [] },
  ...{ hasThumbnail: false, isChanged: false },
});
export const ready = (n: number, name: string): SeriesItem => ({
  ...waiting(n, name),
  ...{ state: 'ready', definition: madeId(n), hasThumbnail: true },
});

const picture = (hue: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 297" width="210" height="297"><path fill="#fff" d="M0 0h210v297H0z"/><path fill="hsl(${hue} 45% 45%)" d="M15 15h180v30H15zM15 60h80v60H15z"/><path fill="hsl(${hue} 45% 80%)" d="M110 60h85v60h-85zM15 135h180v140H15z"/></svg>`;

export type FakeSeries = { board: Series; retried: (number | 'all')[]; pictures: number[] };
/** One series of the person, in memory, whose pages are made again by the jobs of `jobs`. */
export async function simulateSeries(
  context: BrowserContext,
  portal: Portal,
  jobs: Jobs,
): Promise<FakeSeries> {
  const at = '2026-01-15T09:00:00.000Z';
  const fake: FakeSeries = {
    board: { id: SERIES, title: 'Vélos par secteur', createdAt: at, items: [], exportsLeft: 30 },
    ...{ retried: [], pictures: [] },
  };
  await context.route('**/api/series/**', async (route) => {
    const request = route.request();
    const token = (request.headers()['x-esri-authorization'] ?? '').replace(/^Bearer /, '');
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (portal.down.service) return route.abort();
    if (!portal.oauth.accessTokens.has(token)) return json({ error: 'unauthenticated' }, 401);
    const [, , , id, items, n, part] = new URL(request.url()).pathname.split('/');
    if (id !== SERIES) return json({ error: 'not-found' }, 404);
    if (items === undefined) return json(fake.board);
    if (part === 'thumbnail') {
      fake.pictures.push(Number(n));
      return route.fulfill({ contentType: 'image/svg+xml', body: picture(Number(n) * 47) });
    }
    fake.retried.push(items === 'retry' ? 'all' : Number(n));
    jobs.job = { ...running, state: 'prepared', done: 0, total: 1, step: null, series: SERIES };
    return json({ id: JOB, authorize: `/api/jobs/${JOB}/authorize` }, 201);
  });
  return fake;
}
