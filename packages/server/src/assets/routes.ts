import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';
import {
  assetDrawingSchema,
  cleanSvg,
  MAX_ASSET_BYTES,
  MAX_DRAWING_BYTES,
  type RawNode,
  type SvgNode,
} from '@mapstudio/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { idOf } from '../definitions/routes.ts';
import { readOnce } from '../exports/body.ts';
import { ApiFailure, parse } from '../failure.ts';
import { cleanImage, headerOf, unsupported } from './sniff.ts';
import type { createAssets, NewAsset } from './store.ts';

// Type and size are known by then in a picture written by a browser, and in those of cameras.
const HEAD_BYTES = 256 * 1024;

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
  (assets: ReturnType<typeof createAssets>): ((app: FastifyInstance) => Promise<void>) =>
  async (app) => {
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
        // Before the body is read.
        onRequest: (request) =>
          assets.requireRoom(request.user, Number(request.headers['content-length']) || 0),
      },
      async (request, reply) => {
        if (!request.body) throw unsupported();
        return reply.code(201).send(await assets.add(request.user, request.body as NewAsset));
      },
    );
    // Only for its owner. The images of the skins, and shared infographics, will open it to others.
    app.get('/assets/:id', async (request, reply) => {
      const id = idOf(request);
      const { type, size } = await assets.find(request.user, id);
      return (
        reply
          .type(type)
          .header('Content-Length', size)
          // Opened as a page, it would still run nothing.
          .header('Content-Disposition', 'attachment')
          .header('Content-Security-Policy', "default-src 'none'; sandbox")
          .header('Cross-Origin-Resource-Policy', 'same-origin')
          .header('Cache-Control', 'private, max-age=31536000, immutable')
          .send(Readable.from(assets.pieces(id, size)))
      );
    });
  };
