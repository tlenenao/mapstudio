import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { afterSeen } from './seen.ts';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());
/** A page that the person hides and shows. */
const page = () => {
  const target = Object.assign(new EventTarget(), { hidden: false });
  const turn = (hidden: boolean) => {
    target.hidden = hidden;
    target.dispatchEvent(new Event('visibilitychange'));
  };
  return { target, turn };
};

test('the time of a hidden page does not count: it draws nothing', () => {
  const { target, turn } = page();
  const act = vi.fn();
  afterSeen(1000, act, target);
  vi.advanceTimersByTime(900);
  turn(true);
  vi.advanceTimersByTime(60_000);
  expect(act).not.toHaveBeenCalled();
  turn(false);
  vi.advanceTimersByTime(999);
  expect(act).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(act).toHaveBeenCalledOnce();
});
test('a page that is hidden at first counts from its return, and nothing is left once stopped', () => {
  const { target, turn } = page();
  target.hidden = true;
  const act = vi.fn();
  const stop = afterSeen(1000, act, target);
  vi.advanceTimersByTime(5000);
  turn(false);
  stop();
  turn(true);
  turn(false);
  vi.advanceTimersByTime(5000);
  expect(act).not.toHaveBeenCalled();
});
