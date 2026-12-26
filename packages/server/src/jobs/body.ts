type Body = { headers: Record<string, string>; body: BodyInit; duplex?: 'half' };

const headers = { 'content-type': 'application/json' };
// A multiple of three: the pieces of base64 then follow each other without any sign between them.
const PIECE = 48 * 1024;

/**
 * A request in JSON whose files are written piece by piece: each would otherwise be held four times. `files`: by the
 * text that stands for each one in `value`, which nothing else there may hold. The body is made again at each call.
 */
export function bodyOf(value: unknown, files: ReadonlyMap<string, Uint8Array> = new Map()): () => Body {
  const text = JSON.stringify(value);
  if (files.size === 0) return () => ({ headers, body: text });
  const parts: (string | Uint8Array)[] = [];
  let left = text;
  for (const { at, mark } of [...files.keys()]
    .map((mark) => ({ mark, at: text.indexOf(`"${mark}"`) }))
    .toSorted((a, b) => a.at - b.at)) {
    if (at < 0) throw new Error('No place for a file');
    const from = at - (text.length - left.length);
    parts.push(left.slice(0, from + 1), files.get(mark) as Uint8Array);
    left = left.slice(from + 1 + mark.length);
  }
  parts.push(left);
  const size = parts.reduce(
    (sum, part) =>
      sum + (typeof part === 'string' ? Buffer.byteLength(part) : 4 * Math.ceil(part.length / 3)),
    0,
  );
  async function* pieces() {
    for (const part of parts) {
      if (typeof part === 'string') {
        yield Buffer.from(part);
        continue;
      }
      const { buffer, byteOffset, length } = part;
      const bytes = Buffer.from(buffer, byteOffset, length);
      for (let from = 0; from < length; from += PIECE)
        yield Buffer.from(bytes.toString('base64', from, Math.min(from + PIECE, length)));
    }
  }
  return () => ({
    headers: { ...headers, 'content-length': String(size) },
    ...{ body: pieces() as unknown as BodyInit, duplex: 'half' },
  });
}
