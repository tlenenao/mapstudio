import { type AssetResponse, assetDrawingSchema, assetResponseSchema, type SvgNode } from '@mapstudio/core';
import { ApiFailure, type SignedRequest } from './api.ts';

export type Assets = {
  /**
   * A PNG or a JPEG, already written again by a canvas, or a drawing that `cleanSvg` gave. The browser must apply the EXIF
   * orientation first: the service removes it, and the image would lie on its side. One at a time for each person. The
   * same one twice gives the same identifier.
   */
  add(asset: Blob | SvgNode, signal?: AbortSignal): Promise<AssetResponse>;
  read(id: string, signal?: AbortSignal): Promise<Blob | SvgNode>;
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
  const optional = (signal?: AbortSignal) => (signal ? { signal } : {});
  return {
    add: async (asset, signal) =>
      understand(
        await request('POST', '/api/assets', { body: asset, ...optional(signal) }),
        assetResponseSchema,
      ),
    async read(id, signal) {
      const response = await request('GET', `/api/assets/${id}`, optional(signal));
      const type = response.headers.get('Content-Type') ?? '';
      if (type.startsWith('application/json')) return understand(response, assetDrawingSchema);
      const image = await response.blob().catch(() => {
        throw new ApiFailure('offline');
      });
      if (image.size === 0 || !/^image\/(?:png|jpeg)$/.test(type)) throw new ApiFailure('unavailable');
      return image;
    },
  };
}
