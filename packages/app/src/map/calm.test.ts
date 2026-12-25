import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createCalm } from './calm.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const NEVER = new AbortController().signal;
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const pointer = (type: string, buttons = 1) => Object.assign(new Event(type), { pointerId: 1, buttons });
function begin(signal = NEVER) {
  const page = new EventTarget();
  const calm = createCalm(page, Date.now);
  const drawn = vi.fn();
  const wait = () => void calm.whenCalm(signal).then(drawn, () => {});
  return { page, calm, drawn, wait };
}

test('a redraw waits until the person has finished', async () => {
  const { page, drawn, wait } = begin();
  page.dispatchEvent(pointer('pointerdown'));
  wait();
  await pass(5000);
  expect(drawn).not.toHaveBeenCalled();
  page.dispatchEvent(pointer('pointerup', 0));
  await pass(149);
  expect(drawn).not.toHaveBeenCalled();
  await pass(1);
  expect(drawn).toHaveBeenCalledOnce();
});
test('nothing to wait for when nobody does anything, even when the pointer only passes by', async () => {
  const { page, drawn, wait } = begin();
  page.dispatchEvent(pointer('pointermove', 0));
  wait();
  await pass(0);
  expect(drawn).toHaveBeenCalledOnce();
});
test.each(['keydown', 'wheel'])('each %s starts the wait again', async (type) => {
  const { page, drawn, wait } = begin();
  page.dispatchEvent(new Event(type));
  wait();
  await pass(100);
  page.dispatchEvent(new Event(type));
  await pass(149);
  expect(drawn).not.toHaveBeenCalled();
  await pass(1);
  expect(drawn).toHaveBeenCalledOnce();
});
test('a button released where the page could not see it is seen at the next move', async () => {
  const { page, drawn, wait } = begin();
  page.dispatchEvent(pointer('pointerdown'));
  page.dispatchEvent(pointer('pointermove', 0));
  wait();
  await pass(150);
  expect(drawn).toHaveBeenCalledOnce();
});
test('a choice that others may follow holds the redraw longer', async () => {
  const { page, calm, drawn, wait } = begin();
  calm.hold(300);
  page.dispatchEvent(new Event('keydown'));
  wait();
  await pass(299);
  expect(drawn).not.toHaveBeenCalled();
  await pass(1);
  expect(drawn).toHaveBeenCalledOnce();
});
test('who gives up is not told, and a closed one hears nothing more', async () => {
  const stop = new AbortController();
  const { page, calm, drawn, wait } = begin(stop.signal);
  page.dispatchEvent(pointer('pointerdown'));
  wait();
  stop.abort();
  page.dispatchEvent(pointer('pointerup', 0));
  await pass(1000);
  expect(drawn).not.toHaveBeenCalled();
  calm.close();
  page.dispatchEvent(pointer('pointerdown'));
  await calm.whenCalm(NEVER);
});
