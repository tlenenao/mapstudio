import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import {
  assetDrawingSchema,
  cleanSvg,
  MAX_ASSET_BYTES,
  MAX_DRAWING_BYTES,
  type RawNode,
  type SvgNode,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { idOf } from '../definitions/routes.ts';
import { readOnce } from '../exports/body.ts';
import { ApiFailure, parse } from '../failure.ts';
import type { User } from '../identity.ts';
import { cleanImage, headerOf, unsupported } from './sniff.ts';
import type { createAssets, NewAsset } from './store.ts';

const placeSchema = z.object({ id: z.uuid(), asset: z.uuid().toLowerCase() });

// Type and size are known by then in a picture written by a browser, and in those of cameras.
const HEAD_BYTES = 256 * 1024;

// A page of 20 images opens at once. Those that nobody takes hold memory.
const READS_AT_ONCE = 24;
// A proxy takes the image at once.
const TAKING_MS = 60_000;
// Of 8 MB. Apart from the 30 MB of the other writes, which slow images would block: scripts/pdf-checks/run.mjs measures
// the memory.
const UPLOADS_AT_ONCE = 3;

/** Takes a place until the connection of the answer closes. False: the client has left already. */
export function createPlaces(forEach: number, forAll = Number.POSITIVE_INFINITY) {
  // The person of each. In memory: one process only (ADR-30).
  const taken: string[] = [];
  return ({ username }: User, raw: ServerResponse): boolean => {
    // It left while the Portal answered: no event will give the place back.
    if (raw.closed) return false;
    if (taken.filter((name) => name === username).length >= forEach) throw new ApiFailure('quota');
    if (taken.length >= forAll) throw new ApiFailure('unavailable', { reason: 'BUSY' });
    taken.push(username);
    raw.once('close', () => taken.splice(taken.indexOf(username), 1));
    return true;
  };
}

/** The same bytes, but an error as soon as their start is that of no image that the service takes. */
async function* watched(stream: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
  const head = Buffer.allocUnsafe(HEAD_BYTES);
  let [filled, next, known] = [0, 64, false];
  let refusal: unknown;
  for await (const part of stream) {
    // The rest is dropped as it comes: a connection cut now would hide the reason from the person.
    if (refusal) continue;
    if (!known) {
      filled += part.copy(head, filled);
      // Not at each part: a thousand small ones would be a thousand readings.
      if (filled >= next) {
        next = Math.min(2 * filled, HEAD_BYTES);
        try {
          known = headerOf(head.subarray(0, filled)) !== null;
          if (!known && filled === HEAD_BYTES) throw unsupported();
        } catch (error) {
          refusal = error;
          continue;
        }
      }
    }
    yield part;
  }
  if (refusal) throw refusal;
}

/** Its size must be told: it is refused before the first byte. */
export const readImage = async (
  stream: AsyncIterable<Buffer>,
  length: string | undefined,
): Promise<NewAsset> => cleanImage(await readOnce(watched(stream), length, MAX_ASSET_BYTES));

const rawOf = ({ tag, attributes, children }: SvgNode): RawNode => ({
  tag,
  attributes: Object.fromEntries(Object.entries(attributes).map(([name, value]) => [name, String(value)])),
  children: children.map((child) => (typeof child === 'string' ? child : rawOf(child))),
});

export async function readDrawing(
  stream: AsyncIterable<Buffer>,
  length: string | undefined,
): Promise<NewAsset> {
  const body = await readOnce(stream, length, MAX_DRAWING_BYTES);
  let input: unknown;
  try {
    input = JSON.parse(body.toString());
  } catch {
    // Its message repeats the text.
    throw new ApiFailure('invalid');
  }
  // The browser cleaned it. Again here, because anyone can write to this address.
  const result = cleanSvg(rawOf(parse(assetDrawingSchema, input)));
  if ('problem' in result) throw unsupported();
  const { drawing } = result;
  // The cleaner always writes it, with two lengths above 0.
  const [, , width, height] = (drawing.attributes.viewBox as string).split(' ').map(Number) as [
    number,
    number,
    number,
    number,
  ];
  return { type: 'application/json', width, height, bytes: Buffer.from(JSON.stringify(drawing)) };
}

export const assetRoutes =
  (
    assets: Omit<ReturnType<typeof createAssets>, 'copyTo' | 'give'>,
  ): ((app: FastifyInstance) => Promise<void>) =>
  async (app) => {
    const takeUpload = createPlaces(1, UPLOADS_AT_ONCE);
    const takeRead = createPlaces(READS_AT_ONCE);
    const reading =
      (read: typeof readImage) =>
      (request: FastifyRequest, stream: IncomingMessage): Promise<NewAsset> =>
        read(stream, request.headers['content-length']);
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('application/json', reading(readDrawing));
    // Whatever it says it is.
    app.addContentTypeParser('*', reading(readImage));

    app.post(
      '/assets',
      {
        bodyLimit: MAX_ASSET_BYTES,
        config: { ownLimit: true },
        // Before the body is read. The room of the person comes after: an image that is there already needs none.
        onRequest: async (request, { raw }) => {
          takeUpload(request.user, raw);
        },
      },
      async (request, reply) => {
        if (!request.body) throw unsupported();
        return reply.code(201).send(await assets.add(request.user, request.body as NewAsset));
      },
    );
    async function give(
      request: FastifyRequest,
      reply: FastifyReply,
      id: string,
      find: () => ReturnType<typeof assets.find>,
    ) {
      const { raw } = reply;
      if (takeRead(request.user, raw)) {
        const timer = setTimeout(() => {
          // The answer has started: nothing else tells why it stops.
          request.log.error({ reason: 'FILE_NOT_TAKEN' }, 'request failed');
          raw.destroy();
        }, TAKING_MS);
        raw.once('close', () => clearTimeout(timer));
      }
      const { type, size } = await find();
      return (
        reply
          .type(type)
          .header('Content-Length', size)
          // Opened as a page, it would still run nothing.
          .header('Content-Disposition', 'attachment')
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .header('Cross-Origin-Resource-Policy', 'same-origin')
          // `Cache-Control` stays `no-store`: on a shared computer, a copy on the disk would open to the next person.
          .send(Readable.from(assets.pieces(id, size)))
      );
    }
    // Only for its owner. The images of the skins will open it to others.
    app.get('/assets/:id', async (request, reply) => {
      const id = idOf(request);
      return give(request, reply, id, () => assets.find(request.user, id));
    });
    // For whoever reads the infographic that names it.
    app.get('/definitions/:id/assets/:asset', async (request, reply) => {
      const { id, asset } = parse(placeSchema, request.params, 'not-found');
      return give(request, reply, asset, () => assets.findIn(request.user, id, asset));
    });
    app.get('/models/:id/assets/:asset', async (request, reply) => {
      const { id, asset } = parse(placeSchema, request.params, 'not-found');
      return give(request, reply, asset, () => assets.findInModel(request.user, id, asset));
    });
  };
