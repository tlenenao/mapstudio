import { expect, test } from 'vitest';
import { securityHeaders } from './index.ts';

test('sends the production headers, with the addresses the browser may call', () => {
  const headers = securityHeaders(['https://portal.example', 'https://server.example:6443']);
  expect(Object.keys(headers).sort()).toEqual([
    'Content-Security-Policy',
    'Referrer-Policy',
    'X-Content-Type-Options',
  ]);
  expect(headers['Referrer-Policy']).toBe('no-referrer');
  expect(headers['X-Content-Type-Options']).toBe('nosniff');
  expect(headers['Content-Security-Policy']?.split('; ')).toEqual([
    "default-src 'none'",
    // Never 'unsafe-eval' nor 'unsafe-inline'.
    "script-src 'self' 'wasm-unsafe-eval'",
    expect.stringMatching(/^style-src 'self'( 'sha256-[\w+/]{43}=')*$/),
    expect.stringMatching(/^style-src-attr 'unsafe-hashes'( 'sha256-[\w+/]{43}='){2}$/),
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "connect-src 'self' https://portal.example https://server.example:6443",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ]);
});
// The page of the render: it calls no portal, and opens no map.
test('allows only its own origin without an address, and nothing for the maps', () => {
  expect(securityHeaders([])['Content-Security-Policy']?.split('; ')).toEqual([
    "default-src 'none'",
    "script-src 'self'",
    expect.stringMatching(/^style-src 'self'( 'sha256-[\w+/]{43}=')*$/),
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "worker-src 'self'",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ]);
});
// A source with a path would allow that very path only, and none of the requests below it.
test.each([
  ['https://portal.example/portal', 'https://portal.example'],
  ['https://portal.example:7443/', 'https://portal.example:7443'],
  ['http://127.0.0.1:21000/portal/sharing/rest?f=json', 'http://127.0.0.1:21000'],
])('keeps the origin of %s', (address, origin) => {
  expect(securityHeaders([address])['Content-Security-Policy']).toContain(`connect-src 'self' ${origin}; `);
});
test.each([
  '',
  '*',
  'https:',
  'https://',
  'https://*',
  'https://*.example',
  "'unsafe-inline'",
  'wss://portal.example',
  'portal.example',
  'https://portal.example?x',
  'https://a.example https://b.example',
  'https://a.example/portal https://b.example',
  'https://a.example/portal; script-src *',
  'https://a.example/portal,https://b.example',
  'https://a.example/portal\n',
  'https://someone:secret@a.example/portal',
  'https://a.example/portal/someone:secret@b.example',
  'https://a.example; script-src *',
  'https://a.example,https://b.example',
  'https://a.example\nX-Other: 1',
])('refuses the address %j', (address) => {
  expect(() => securityHeaders(['https://portal.example', address])).toThrow('Address 2 ');
});
test('does not repeat a refused address, which may hold a password', () => {
  expect(() => securityHeaders(['https://someone:secret@a.example'])).toThrow(/^(?!.*secret)/);
});
