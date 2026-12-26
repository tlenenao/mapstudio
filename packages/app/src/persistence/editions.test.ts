import { newDefinition } from '@mapstudio/core';
import { expect, test } from 'vitest';
import { createRequest } from './api.ts';
import { createEditions, Newer, Unsure } from './editions.ts';
import { createFakeService } from './testing/service.ts';

const ID = '00000000-0000-4000-8000-000000000001';
const fresh = async () => ({ token: 'secret', username: 'demo', expiresAt: 0 });
const auth = { freshToken: fresh, refresh: fresh };
function begin() {
  const service = createFakeService();
  service.seed(ID, newDefinition('page-1'));
  return { service, editions: createEditions(createRequest({ auth, fetch: service.fetch, tab: 'tab' })) };
}
const signal = new AbortController().signal;
const body = { name: 'Janvier', document: {}, results: [] } as never;

test('tried again after an answer that nobody could look for, it is found, not made twice', async () => {
  const { service, editions } = begin();
  let isDown = false;
  service.fate = ({ name }) => {
    isDown ||= name === 'POST editions';
    return isDown ? 'lost' : 'served';
  };
  await expect(editions.freeze(ID, body, signal)).rejects.toBeInstanceOf(Unsure);
  service.fate = () => 'served';
  const { edition } = await editions.freeze(ID, body, signal);
  expect((await editions.list(ID)).map(({ id }) => id)).toEqual([edition.id]);
  // Once found, the same name is that of another edition.
  await editions.freeze(ID, body, signal);
  expect(await editions.list(ID)).toHaveLength(2);
});
test('pressed again under another name after a lost answer, it is still that one', async () => {
  const { service, editions } = begin();
  service.fate = ({ name }) => (name === 'POST editions' ? 'lost' : 'unreachable');
  await expect(editions.freeze(ID, body, signal)).rejects.toBeInstanceOf(Unsure);
  service.fate = () => 'served';
  const again = { ...(body as object), name: 'Autre' } as never;
  // The dialog was closed meanwhile: another client.
  const reopened = createEditions(createRequest({ auth, fetch: service.fetch, tab: 'tab' }));
  expect((await reopened.freeze(ID, again, signal)).edition.name).toBe('Janvier');
  expect(await editions.list(ID)).toHaveLength(1);
});
test('an answer that is lost is found by its identifier, not by its name', async () => {
  const { service, editions } = begin();
  await editions.freeze(ID, body, signal);
  service.fate = ({ name }) => (name === 'POST editions' ? 'unreachable' : 'served');
  // Another one of the same name is there: this one was not made.
  await expect(editions.freeze(ID, body, signal)).rejects.toMatchObject({ code: 'offline' });
  service.fate = ({ name }) => (name === 'POST editions' ? 'lost' : 'served');
  const { edition } = await editions.freeze(ID, body, signal);
  expect((await editions.list(ID))[0]?.id).toBe(edition.id);
});
test('one made elsewhere since is told, not doubled', async () => {
  const { editions } = begin();
  const { edition } = await editions.freeze(ID, body, signal, null);
  // Another tab, which compared with nothing.
  await expect(editions.freeze(ID, body, signal, null)).rejects.toBeInstanceOf(Newer);
  await editions.freeze(ID, body, signal, edition.id);
  expect(await editions.list(ID)).toHaveLength(2);
});
test('after a page changed meanwhile, it is another edition', async () => {
  const { service, editions } = begin();
  service.fate = () => 'lost';
  await expect(editions.freeze(ID, body, signal)).rejects.toBeInstanceOf(Unsure);
  service.fate = () => 'served';
  service.find(ID).revision = 2;
  await editions.freeze(
    ID,
    { ...(body as object), document: { metadata: { revision: 2 } } } as never,
    signal,
  );
  expect((await editions.list(ID)).map(({ revision }) => revision)).toEqual([2, 1]);
});
test('another format is made once, and read as any file', async () => {
  const { service, editions } = begin();
  const { edition } = await editions.freeze(ID, body, signal);
  const { file } = await editions.make(edition.id, 'png', signal);
  expect((await editions.make(edition.id, 'png', signal)).file).toEqual(file);
  expect((await editions.list(ID))[0]?.files.map(({ output }) => output)).toEqual([
    'document',
    'pdf-accessible',
    'png',
  ]);
  expect(await (await editions.file(file.id, signal)).text()).toBe('png');
  service.fate = () => 'unreachable';
  await expect(editions.file(file.id, signal)).rejects.toMatchObject({ code: 'offline' });
});
