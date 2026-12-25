import { randomUUID } from 'node:crypto';
import type { Definition } from '@mapstudio/core';
import { sql } from 'kysely';
import { expect, test } from 'vitest';
import { describeWithDatabase, useDatabase } from '../testing/database.ts';
import { config, open, startService, titled } from '../testing/service.ts';

type Every = Definition['refresh']['every'];

describeWithDatabase('the infographics to refresh', () => {
  const context = useDatabase();
  const { database } = context.open();
  const service = startService(database, { config: { ...config, timeZone: 'Pacific/Auckland' } });
  const { clock } = service;
  const at = (moment: string) => {
    clock.now = Date.parse(moment);
  };
  const idOf = (url: string) => url.split('/').at(-1) as string;
  const definitionOf = (every: Every, changes: Partial<Definition['parameters']> = {}): Definition => {
    const definition = titled(`Titre ${every}`);
    return {
      ...{ ...definition, refresh: { every } },
      parameters: {
        ...{ ...definition.parameters, period: { kind: 'last-complete', unit: 'month' } },
        ...changes,
      },
    };
  };
  const person = () => {
    const username = `person-${randomUUID()}`;
    const call = service.as(username);
    const due = async () => {
      const { status, body } = await call('GET', '/api/refreshes');
      expect(status).toBe(200);
      return body.items;
    };
    return { username, call, due };
  };
  const freeze = async (definition: string, author: string) => {
    const id = randomUUID();
    await sql`insert into editions (id, definition_id, revision, name, author, definition, results, sources, created_at)
      values (${id}::uuid, ${definition}::uuid, 1, 'Janvier', ${author}, '{}', '[]', '{}', ${new Date(clock.now)})`.execute(
      database,
    );
    return { id, createdAt: new Date(clock.now).toISOString() };
  };

  test('are due from the first day of the next period, in the configured time zone', async () => {
    const { username, call, due } = person();
    at('2026-01-15T10:00:00Z');
    const id = idOf(await open(call, definitionOf('month')));
    await open(call, definitionOf(null));
    await open(call, definitionOf('quarter'));
    expect(await due()).toEqual([]);
    // Still 31 January in UTC, but one hour into 1 February there: 13 hours ahead.
    at('2026-01-31T10:59:00Z');
    expect(await due()).toEqual([]);
    at('2026-01-31T12:00:00Z');
    const item = { id, title: 'Titre month', every: 'month', lastEdition: null, isRolling: true };
    expect(await due()).toEqual([item]);
    // Made on 1 February there.
    const lastEdition = await freeze(id, username);
    expect(await due()).toEqual([]);
    at('2026-02-28T10:00:00Z');
    expect(await due()).toEqual([]);
    at('2026-02-28T11:00:00Z');
    expect(await due()).toEqual([{ ...item, lastEdition }]);
  });
  test('the last edition counts, not the first', async () => {
    const { username, call, due } = person();
    at('2026-01-15T10:00:00Z');
    const id = idOf(await open(call, definitionOf('year')));
    await freeze(id, username);
    at('2027-02-01T10:00:00Z');
    expect(await due()).toMatchObject([{ lastEdition: { createdAt: '2026-01-15T10:00:00.000Z' } }]);
    await freeze(id, username);
    expect(await due()).toEqual([]);
  });
  test('a fixed period is told apart: nothing would change', async () => {
    const { call, due } = person();
    at('2026-01-15T10:00:00Z');
    await open(call, definitionOf('month', { period: { kind: 'year', year: 2025 } }));
    at('2026-03-15T10:00:00Z');
    expect(await due()).toMatchObject([{ isRolling: false }]);
  });
  test('those of another person and of the bin are not there', async () => {
    const [someone, other] = [person(), person()];
    at('2026-01-15T10:00:00Z');
    const url = await open(someone.call, definitionOf('month'));
    at('2026-03-15T10:00:00Z');
    expect(await other.due()).toEqual([]);
    expect(await someone.due()).toHaveLength(1);
    await someone.call('DELETE', url);
    expect(await someone.due()).toEqual([]);
  });
  test('one that can no longer be read is left out, and named in the log by its identifier only', async () => {
    const { username, call, due } = person();
    at('2026-01-15T10:00:00Z');
    const urls = [];
    for (let i = 0; i < 4; i++) urls.push(await open(call, definitionOf('month')));
    const [good, ...bad] = urls.map(idOf) as [string, string, string, string];
    const broken = [
      '{"title":"secret"}',
      JSON.stringify({ ...definitionOf('month'), refresh: { every: 'week' } }),
      JSON.stringify({ ...definitionOf('month'), schemaVersion: 999 }),
    ];
    for (const [i, text] of broken.entries())
      await sql`update definitions set definition = ${text}::jsonb where id = ${bad[i]}::uuid`.execute(
        database,
      );
    at('2026-03-15T10:00:00Z');
    expect((await due()).map(({ id }: { id: string }) => id)).toEqual([good]);
    const lines = service.lines.filter((line) => line.includes('unreadable definition'));
    expect(lines).toHaveLength(3);
    for (const id of bad) expect(lines.join()).toContain(id);
    for (const word of ['secret', 'Titre', username]) expect(lines.join()).not.toContain(word);
  });
  test('50 at most, the most overdue first', async () => {
    const { call, due } = person();
    at('2026-02-15T10:00:00Z');
    const late = idOf(await open(call, definitionOf('month')));
    at('2026-01-15T10:00:00Z');
    const latest = idOf(await open(call, definitionOf('month')));
    await sql`insert into definitions (id, owner, revision, title, format, definition, created_at, updated_at)
      select gen_random_uuid(), owner, 1, title, format, definition, '2026-03-01', updated_at
      from definitions, generate_series(1, 60) where id = ${late}::uuid`.execute(database);
    at('2026-05-15T10:00:00Z');
    const items = await due();
    expect(items).toHaveLength(50);
    expect(items.slice(0, 2).map(({ id }: { id: string }) => id)).toEqual([latest, late]);
  });
});
