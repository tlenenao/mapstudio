export type MapErrorCode =
  | 'session-lost'
  | 'forbidden'
  // A public server, which is asked without a token.
  | 'sign-in-needed'
  | 'redirected'
  | 'not-found'
  | 'unreachable'
  // Answers were still coming at the end of the time: a slow server, or a map that asks for much.
  | 'too-slow'
  // Every server has answered, and the map is still not drawn.
  | 'too-heavy'
  // The browser has stopped drawing it: the graphics card began again, or has too much to hold.
  | 'context-lost'
  | 'unsupported'
  | 'sdk-missing'
  | 'print-failed'
  | 'print-size';
/** What the rest of the application knows of a failure: never an error of the SDK, whose details hold addresses. */
export class MapError extends Error {
  override name = 'MapError';
  readonly code: MapErrorCode;
  readonly layer: string | null;
  /** The font whose file the server does not have: `noto-sans-bold`. */
  readonly font: string | null;
  constructor(code: MapErrorCode, layer: string | null = null, detail = '', font: string | null = null) {
    super(`map: ${code}${detail && `, ${detail}`}`);
    this.code = code;
    this.layer = layer;
    this.font = font;
  }
}
/** Of an answer that is not one: another try would give the same. */
export const NOT_ASKED = 'not what was asked';
type Details = { httpStatus?: number; url?: string; raw?: unknown; error?: unknown };
type Coded = { code?: string; details?: Details };
export const statusOf = (error: unknown): number | undefined =>
  (error as { details?: Details } | null)?.details?.httpStatus;

/** Of what the SDK, or the session, threw. Not for the end of an AbortSignal. */
export function mapError(error: unknown, layer: string | null = null): MapError {
  // The SDK wraps what an interceptor throws, once or twice.
  for (let inner = error, depth = 0; inner && depth < 5; depth++) {
    if (inner instanceof MapError)
      return layer === null || layer === inner.layer ? inner : new MapError(inner.code, layer);
    const { code, details, name = '', message = '' } = inner as Partial<Error> & Coded;
    // Of `Auth`, which this package does not import, and of `lastCheck`, of which the SDK makes a plain copy.
    if (code === 'session-lost' || code === 'redirected' || code === 'forbidden' || code === 'sign-in-needed')
      return new MapError(code, layer);
    // A program of the SDK, or a part of its code, that did not come: it is not asked for again before the page is.
    if (/^(Runtime|Compile)Error$/.test(name) || /dynamically imported module/i.test(message))
      return new MapError('sdk-missing', layer);
    // A scene, or anything else that is not a flat map; another version; then a kind of layer that the SDK does not know.
    if (
      /^webmap:(invalid-portal-item|(unsupported|invalid)-version)$/.test(name) ||
      /^layer:un\w+-layer-type$/.test(name)
    )
      return new MapError('unsupported', layer);
    if (name === 'identity-manager:not-authorized') return new MapError('forbidden', layer);
    const status = details?.httpStatus;
    if (status && [401, 403, 498, 499].includes(status)) return new MapError('forbidden', layer);
    // The portal says 400 of an item that is gone.
    if (status === 404 || (status === 400 && /\/content\/items\//.test(details?.url ?? '')))
      return new MapError('not-found', layer);
    inner = details?.raw ?? details?.error;
  }
  return new MapError('unreachable', layer);
}
