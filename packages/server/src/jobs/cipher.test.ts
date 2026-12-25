import { createSecretKey, randomBytes } from 'node:crypto';
import { expect, test } from 'vitest';
import { seal, unseal } from './cipher.ts';

const key = createSecretKey(randomBytes(32));
const owner = { job: 'job-1', author: 'amber' };

test('opens what it closed, which shows nothing and never repeats', () => {
  const [one, two] = [seal(key, owner, 'hidden é'), seal(key, owner, 'hidden é')];
  expect(unseal(key, owner, one)).toBe('hidden é');
  expect(one.includes('hidden')).toBe(false);
  expect(one.subarray(0, 12).equals(two.subarray(0, 12))).toBe(false);
});
test('refuses another job, another person, another key, and any byte changed or missing', () => {
  const closed = seal(key, owner, 'hidden');
  expect(() => unseal(key, { ...owner, job: 'job-2' }, closed)).toThrow();
  expect(() => unseal(key, { ...owner, author: 'basil' }, closed)).toThrow();
  expect(() => unseal(createSecretKey(randomBytes(32)), owner, closed)).toThrow();
  for (let i = 0; i < closed.length; i++) {
    const changed = Buffer.from(closed);
    changed[i] = (changed[i] as number) ^ 1;
    expect(() => unseal(key, owner, changed), `byte ${i}`).toThrow();
    expect(() => unseal(key, owner, closed.subarray(0, i)), `${i} bytes`).toThrow();
  }
});
