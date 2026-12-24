// Of the one <style> element that React Aria adds to the page. The browser tests fail when an update changes it.
const REACT_ARIA_STYLE = 'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=';

// An origin, then perhaps a path, which the policy must not hold: it would allow that very path only.
// Refuses credentials, and what would add a source, a directive or a header.
const ADDRESS = /^(https?:\/\/[\w.-]+(?::\d+)?)(?:\/[^\s;,@]*)?$/;

// Headers of every page. The server sends them, and the browser tests run under them.
export function securityHeaders(connect: readonly string[]): Record<string, string> {
  const origins = connect.map((address, i) => {
    const origin = ADDRESS.exec(address)?.[1];
    // Without the address, which may hold a password.
    if (!origin) throw new Error(`Address ${i + 1} to connect to is not a plain http or https address`);
    return origin;
  });
  return {
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'self'",
      `style-src 'self' '${REACT_ARIA_STYLE}'`,
      "font-src 'self'",
      "img-src 'self' data: blob:",
      "worker-src 'self'",
      ["connect-src 'self'", ...origins].join(' '),
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}
