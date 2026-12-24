// Of the one <style> element that React Aria adds to the page. The browser tests fail when an update changes it.
const REACT_ARIA_STYLE = 'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=';

// Of the two `style` attributes that the SDK writes on every map: of its picture, and of a hidden box. Refused, each map
// would fill the log with violations.
const MAP_STYLES = [
  'sha256-hAgZOSfZBYQZ8qQASF5VfjttYTqXccNlDazuK5WjIlw=',
  'sha256-2EA12+9d+s6rrc0rkdIjfmjbh6p2o0ZSXs4wbZuk/tA=',
];

// An origin, then perhaps a path, which the policy must not hold: it would allow that very path only.
// Refuses credentials, and what would add a source, a directive or a header.
const ADDRESS = /^(https?:\/\/[\w.-]+(?::\d+)?)(?:\/[^\s;,@]*)?$/;

// Headers of every page. The server sends them, and the browser tests run under them.
// A page that calls no portal, that of the render, opens no map: it gets none of what the SDK of the maps needs. Only
// that is allowed: packages/app/tests/map-session.spec.ts takes away each permission in turn.
export function securityHeaders(connect: readonly string[]): Record<string, string> {
  const origins = connect.map((address, i) => {
    const origin = ADDRESS.exec(address)?.[1];
    // Without the address, which may hold a password.
    if (!origin) throw new Error(`Address ${i + 1} to connect to is not a plain http or https address`);
    return origin;
  });
  const maps = origins.length > 0;
  return {
    'Content-Security-Policy': [
      "default-src 'none'",
      `script-src 'self'${maps ? " 'wasm-unsafe-eval'" : ''}`,
      `style-src 'self' '${REACT_ARIA_STYLE}'`,
      ...(maps ? [`style-src-attr 'unsafe-hashes' ${MAP_STYLES.map((hash) => `'${hash}'`).join(' ')}`] : []),
      "font-src 'self'",
      "img-src 'self' data: blob:",
      // The SDK starts its Workers from a script that it makes: only a script already allowed can do so.
      `worker-src 'self'${maps ? ' blob:' : ''}`,
      ["connect-src 'self'", ...origins].join(' '),
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}
