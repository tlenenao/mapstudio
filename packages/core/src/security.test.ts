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
    "script-src 'self'",
    expect.stringMatching(/^style-src 'self'( 'sha256-[\w+/]{43}=')*$/),
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "worker-src 'self'",
    "connect-src 'self' https://portal.example https://server.example:6443",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ]);
});
test('allows only its own origin without an address', () => {
  expect(securityHeaders([])['Content-Security-Policy']).toContain("connect-src 'self';");
});
test.each([
  'https://a.example https://b.example',
  'https://a.example; script-src *',
  'https://a.example,https://b.example',
  'https://a.example\nX-Other: 1',
])('refuses the address %j', (address) => {
  expect(() => securityHeaders(['https://portal.example', address])).toThrow(/address/i);
});
