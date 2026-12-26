import {
  type JobCreated,
  type JobPlan,
  type JobView,
  jobCreatedSchema,
  jobViewSchema,
  type NoticeList,
  noticeListSchema,
} from '@mapstudio/core';
import { ApiFailure, type RequestOptions, type SignedRequest } from './api.ts';

// 64 MB at most, at 4 Mbit/s.
const FILE_MS = 180_000;

export type JobsClient = {
  create(plan: JobPlan): Promise<JobCreated>;
  read(id: string): Promise<JobView>;
  /** The one that is not over. A person has one at most. */
  active(signal?: AbortSignal): Promise<JobView | null>;
  /** The last one that ended, unless the person has closed it already. */
  ended(): Promise<JobView | null>;
  /** One that is already over, or gone, counts as cancelled. */
  cancel(id: string, signal?: AbortSignal): Promise<void>;
  /** What a job has made, for its author only. Rejects too when its connection is cut midway. */
  file(id: string): Promise<Blob>;
  /** The person has read how it ended: on every device. */
  close(id: string): Promise<void>;
  /** What happened, the last first. Also when the long jobs are off. */
  notices(): Promise<NoticeList['items']>;
  /** The person has seen them. */
  see(ids: readonly string[]): Promise<void>;
};

const listSchema = {
  parse: (input: unknown) => jobViewSchema.array().parse((input as { items: unknown }).items),
};

/** Of an answer that gives a job which waits for the agreement. */
export async function createdIn(response: Response): Promise<JobCreated> {
  const created = await response
    .json()
    .then((body) => jobCreatedSchema.parse(body))
    .catch(() => null);
  // The browser opens it: only that of this job, on this service.
  if (created?.authorize !== `/api/jobs/${created?.id}/authorize`) throw new ApiFailure('unavailable');
  return created;
}

/** The long jobs of the person. `request`: that of `createRequest`. Rejects with an `ApiFailure` only. */
export function createJobsClient(request: SignedRequest): JobsClient {
  // An answer of another shape is not from the service: a proxy, an access point.
  async function ask<T>(
    schema: { parse(input: unknown): T },
    method: string,
    path: string,
    options?: RequestOptions,
  ): Promise<T> {
    const response = await request(method, path, options);
    try {
      return schema.parse(await response.json());
    } catch {
      throw new ApiFailure('unavailable');
    }
  }
  const optional = (signal?: AbortSignal) => (signal ? { signal } : {});
  const read = (id: string) => ask(jobViewSchema, 'GET', `/api/jobs/${id}`);
  const notices = async () => (await ask(noticeListSchema, 'GET', '/api/notifications')).items;
  const see = async (ids: readonly string[]) => {
    if (ids.length > 0) await request('POST', '/api/notifications/read', { body: { ids } });
  };
  const unread = async () => {
    const items = await notices();
    return items.filter((notice) => !notice.read && /^job-(done|failed)$/.test(notice.kind));
  };
  return {
    create: async (plan) => createdIn(await request('POST', '/api/jobs', { body: plan })),
    read,
    active: async (signal) =>
      (await ask(listSchema, 'GET', '/api/jobs?active=', optional(signal)))[0] ?? null,
    ended: async () => {
      const id = (await unread())[0]?.target;
      return id ? read(id) : null;
    },
    cancel: async (id, signal) => {
      try {
        await request('DELETE', `/api/jobs/${id}`, optional(signal));
      } catch (error) {
        if (!(error instanceof ApiFailure && error.code === 'not-found')) throw error;
      }
    },
    file: async (id) => {
      const response = await request('GET', `/api/files/${id}`, { signal: AbortSignal.timeout(FILE_MS) });
      return response.blob().catch(() => {
        throw new ApiFailure('offline');
      });
    },
    close: async (id) => {
      await see((await unread()).filter(({ target }) => target === id).map((notice) => notice.id));
    },
    notices,
    see,
  };
}
