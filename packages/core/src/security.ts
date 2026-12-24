// Of the one <style> element that React Aria adds to the page. The browser tests fail when an update changes it.
const REACT_ARIA_STYLE = 'sha256-38RhXrc7EdReTKsOm23ZPOCUgniTUUcjky8QOOrQx6o=';

// Headers of every page. The server sends them, and the browser tests run under them.
export function securityHeaders(connect: readonly string[]): Record<string, string> {
  for (const address of connect) {
    // Would add a source, a directive or a header.
    if (/[\s;,]/.test(address)) throw new Error(`Invalid address to connect to: ${JSON.stringify(address)}`);
  }
  return {
    'Content-Security-Policy': [
      "default-src 'none'",
      "script-src 'self'",
      `style-src 'self' '${REACT_ARIA_STYLE}'`,
      "font-src 'self'",
      "img-src 'self' data: blob:",
      "worker-src 'self'",
      ["connect-src 'self'", ...connect].join(' '),
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'none'",
    ].join('; '),
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
  };
}
