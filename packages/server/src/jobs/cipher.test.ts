import { createSecretKey, randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { seal, unseal } from './cipher.ts';

const key = createSecretKey(randomBytes(32));

test('opens what it closed, which shows nothing and never repeats', () => {
  const [one, two] = [seal(key, 'job-1', 'hidden é'), seal(key, 'job-1', 'hidden é')];
  expect(unseal(key, 'job-1', one)).toBe('hidden é');
  expect(one.includes('hidden')).toBe(false);
  expect(one.subarray(0, 12).equals(two.subarray(0, 12))).toBe(false);
});
test('refuses another job, another key, and any byte changed or missing', () => {
  const closed = seal(key, 'job-1', 'hidden');
  expect(() => unseal(key, 'job-2', closed)).toThrow();
  expect(() => unseal(createSecretKey(randomBytes(32)), 'job-1', closed)).toThrow();
  for (let i = 0; i < closed.length; i++) {
    const changed = Buffer.from(closed);
    changed[i] = (changed[i] as number) ^ 1;
    expect(() => unseal(key, 'job-1', changed), `byte ${i}`).toThrow();
    expect(() => unseal(key, 'job-1', closed.subarray(0, i)), `${i} bytes`).toThrow();
  }
});
