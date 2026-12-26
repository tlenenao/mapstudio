import { expect, test } from 'vitest';
import { bodyOf } from './body.ts';

test('the files of a request are written in it, in base64, as many times as it is sent', async () => {
  const long = Uint8Array.from({ length: 100_001 }, (_, i) => i % 251);
  const files = new Map([
    ['mark-2', long],
    ['mark-1', Uint8Array.from([1, 2])],
  ]);
  const make = bodyOf({ first: 'mark-1', other: ['é', { file: 'mark-2' }] }, files);
  for (const _ of [1, 2]) {
    const { headers, body } = make();
    const sent = Buffer.concat(await Array.fromAsync(body as unknown as AsyncIterable<Buffer>));
    expect(headers['content-length']).toBe(String(sent.length));
    expect(JSON.parse(sent.toString())).toEqual({
      first: 'AQI=',
      other: ['é', { file: Buffer.from(long).toString('base64') }],
    });
  }
});
test('without any file, a text; without a place for one, no request', () => {
  expect(bodyOf({ a: 1 })().body).toBe('{"a":1}');
  expect(() => bodyOf({}, new Map([['mark', new Uint8Array(1)]]))).toThrow('No place');
});
