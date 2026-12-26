import { type AssetResponse, assetDrawingSchema, assetResponseSchema, type SvgNode } from '@mapstudio/core';
import { ApiFailure, type SignedRequest } from './api.ts';

export type Assets = {
  /**
   * A PNG or a JPEG, already written again by a canvas, or a drawing that `cleanSvg` gave. The browser must apply the EXIF
   * orientation first: the service removes it, and the image would lie on its side. One at a time for each person. The
   * same one twice gives the same identifier.
   */
  add(asset: Blob | SvgNode, signal?: AbortSignal): Promise<AssetResponse>;
  /** `definition`: the infographic that shows it. One of someone else opens through it, and only there. */
  read(id: string, definition?: string): Promise<Blob | SvgNode>;
  /** One that a model shows. */
  readOfModel(id: string, model: string): Promise<Blob | SvgNode>;
};

/** The images of the person. `request`: that of `createRequest`. Rejects with an `ApiFailure` only. */
export function createAssets(request: SignedRequest): Assets {
  // An answer of another shape is not from the service: a proxy, an access point.
  const understand = async <T>(response: Response, schema: { parse(input: unknown): T }): Promise<T> => {
    try {
      return schema.parse(await response.json());
    } catch {
      throw new ApiFailure('unavailable');
    }
  };
  async function imageOf(response: Response): Promise<Blob | SvgNode> {
    const type = response.headers.get('Content-Type') ?? '';
    if (type.startsWith('application/json')) return understand(response, assetDrawingSchema);
    const image = await response.blob().catch(() => {
      throw new ApiFailure('offline');
    });
    if (image.size === 0 || !/^image\/(?:png|jpeg)$/.test(type)) throw new ApiFailure('unavailable');
    return image;
  }
  const optional = (signal?: AbortSignal) => (signal ? { signal } : {});
  return {
    add: async (asset, signal) =>
      understand(
        await request('POST', '/api/assets', { body: asset, ...optional(signal) }),
        assetResponseSchema,
      ),
    async read(id, definition) {
      const response = await request('GET', `/api/assets/${id}`).catch((error) => {
        if (definition === undefined || error?.code !== 'not-found') throw error;
        return request('GET', `/api/definitions/${definition}/assets/${id}`);
      });
      return imageOf(response);
    },
    readOfModel: async (id, model) => imageOf(await request('GET', `/api/models/${model}/assets/${id}`)),
  };
}
