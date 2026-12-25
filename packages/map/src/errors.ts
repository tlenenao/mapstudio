export type MapErrorCode =
  | 'session-lost'
  | 'forbidden'
  | 'redirected'
  | 'not-found'
  | 'unreachable'
  | 'unsupported'
  | 'print-failed'
  | 'print-size';
/** What the rest of the application knows of a failure: never an error of the SDK, whose details hold addresses. */
export class MapError extends Error {
  override name = 'MapError';
  readonly code: MapErrorCode;
  readonly layer: string | null;
  constructor(code: MapErrorCode, layer: string | null = null, detail = '') {
    super(`map: ${code}${detail && `, ${detail}`}`);
    this.code = code;
    this.layer = layer;
  }
}
type Details = { httpStatus?: number; url?: string; raw?: unknown; error?: unknown };
export const statusOf = (error: unknown): number | undefined =>
  (error as { details?: Details } | null)?.details?.httpStatus;

/** Of what the SDK, or the session, threw. Not for the end of an AbortSignal. */
export function mapError(error: unknown, layer: string | null = null): MapError {
  // The SDK wraps what an interceptor throws, once or twice.
  for (let inner = error, depth = 0; inner && depth < 5; depth++) {
    if (inner instanceof MapError) return new MapError(inner.code, layer ?? inner.layer);
    const { code, details, name } = inner as { code?: string; details?: Details; name?: string };
    // Of `Auth`, which this package does not import, and of `lastCheck`, of which the SDK makes a plain copy.
    if (code === 'session-lost' || code === 'redirected' || code === 'forbidden')
      return new MapError(code, layer);
    // A scene, or anything else that is not a flat map; then a kind of layer that the SDK does not know.
    if (name === 'webmap:invalid-portal-item' || /^layer:un\w+-layer-type$/.test(name ?? ''))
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
