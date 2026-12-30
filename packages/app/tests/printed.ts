// A page with maps as the screen, the preview and the file of the real export engine show it, and how far they are.
import { convert, type ExportRequest, FORMATS } from '@mapstudio/core';
import type { Page } from '@playwright/test';
import { exportPdf } from '../../render/src/export-pdf.ts';
import { expect } from './fixtures.ts';

type Size = { width: number; height: number };
const inPixels = (mm: number) => Math.round(convert(mm, 'mm', 'px'));

/** The picture of a map, in base64. Of the size of its frame, whatever the zoom of the page. */
export const pictureOf = (page: Page, selector: string, { width, height }: Size): Promise<string> =>
  page.locator(`${selector} img`).evaluate(
    async (image: HTMLImageElement, [width, height]) => {
      await image.decode();
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')?.drawImage(image, 0, 0, width, height);
      return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64();
    },
    [inPixels(width), inPixels(height)] as [number, number],
  );

/** The page of the open preview, in A4. */
export async function previewOf(page: Page): Promise<Buffer> {
  const sheet = page
    .getByRole('dialog', { name: 'Aperçu avant impression' })
    .getByRole('region', { name: 'Page imprimée' })
    .locator('> div > div');
  const { x, y } = (await sheet.boundingBox()) ?? { x: 0, y: 0 };
  const { width, height } = FORMATS['a4-portrait'];
  // A print can hold thousands of shapes: it is received before it can be drawn.
  await sheet
    .locator('img')
    .evaluateAll((images) => Promise.all(images.map((one) => (one as HTMLImageElement).decode())));
  const clip = { x, y, width: convert(width, 'mm', 'px'), height: convert(height, 'mm', 'px') };
  return page.screenshot({ clip });
}

/** Exports the page. What the application sends goes to the engine itself, in place of the service. */
export async function fileOf(
  page: Page,
  engine: Page,
): Promise<{ pdf: Uint8Array; drawn: Buffer; document: ExportRequest['document'] }> {
  let sent: ExportRequest | null = null;
  await page.route('**/api/definitions/*/exports', (route) => {
    sent = route.request().postDataJSON() as ExportRequest;
    return route.fulfill({ contentType: 'application/pdf', body: '%PDF-1.7' });
  });
  await page.getByRole('button', { name: 'Exporter…', exact: true }).click();
  const file = page.waitForEvent('download', { timeout: 60_000 });
  await page
    .getByRole('dialog', { name: 'Exporter la page' })
    .getByRole('button', { name: 'Exporter', exact: true })
    .click();
  await file;
  const { document } = sent as unknown as ExportRequest;
  expect(document.files).toHaveLength(1);
  await engine.goto('/render');
  const { signal } = new AbortController();
  const pdf = await exportPdf({ signal, open: (use) => use(engine) }, document, 'standard');
  // Written in JavaScript, without types.
  const reader = new URL('../../../scripts/pdf-checks/fidelity.mjs', import.meta.url).href;
  const { drawPdf } = await import(reader);
  return { pdf, drawn: await drawPdf(pdf, 96), document };
}

const FAR = 8;
/**
 * How far the second picture is from the first one, in pixels: the shift that makes them the most alike, and what
 * still differs then, from 0 to 1. `moved`: a shift added to the second one, to see that the measure sees it.
 */
export const shiftOf = (page: Page, first: string, second: string, moved = 0) =>
  page.evaluate(
    async ([first, second, moved, far]) => {
      const read = async (base64: string) => {
        const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
        const { width, height } = image;
        const pen = new OffscreenCanvas(width, height).getContext('2d') as OffscreenCanvasRenderingContext2D;
        pen.fillStyle = '#ffffff';
        pen.fillRect(0, 0, width, height);
        pen.drawImage(image, 0, 0);
        const { data } = pen.getImageData(0, 0, width, height);
        return { width, height, data };
      };
      const [a, b] = [await read(first), await read(second)];
      const [width, height] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
      let best = { x: Number.NaN, y: Number.NaN, differs: Number.POSITIVE_INFINITY };
      for (let dx = -far; dx <= far; dx++)
        for (let dy = -far; dy <= far; dy++) {
          let [sum, count] = [0, 0];
          for (let y = 2 * far; y < height - 2 * far; y += 2)
            for (let x = 2 * far; x < width - 2 * far; x += 2) {
              const [i, j] = [4 * (y * a.width + x), 4 * ((y + dy) * b.width + x + dx - moved)];
              // Colour by colour: a grey line on a blue area may be as light as it is.
              for (let part = 0; part < 3; part++)
                sum += Math.abs((a.data[i + part] ?? 0) - (b.data[j + part] ?? 0)) / 765;
              count++;
            }
          if (sum / count < best.differs) best = { x: dx, y: dy, differs: sum / count };
        }
      return best;
    },
    [first, second, moved, FAR] as const,
  );
export const HALF_MM = convert(0.5, 'mm', 'px');

/** The part of a picture of the page at this place, in base64. */
export const cut = (page: Page, base64: string, { x, y, width, height }: Size & { x: number; y: number }) =>
  page.evaluate(
    async ({ base64, x, y, width, height }) => {
      const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')?.drawImage(image, -x, -y);
      return new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()).toBase64();
    },
    { base64, x: inPixels(x), y: inPixels(y), width: inPixels(width), height: inPixels(height) },
  );

/**
 * What differs between two pictures of the same map, from 0 to 1. `pixels`: the share of those whose colour is not
 * among those of the other one around the same place, a pixel away at most, in either way. `ink`: the
 * largest difference of the mean colour of a square of 5 mm, for what is drawn at random or as an image.
 */
export const differenceOf = (page: Page, first: string, second: string) =>
  page.evaluate(
    async ([first, second, cell]) => {
      const read = async (base64: string) => {
        const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
        const pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
        if (!pen) throw new Error('no canvas');
        pen.fillStyle = '#ffffff';
        pen.fillRect(0, 0, image.width, image.height);
        pen.drawImage(image, 0, 0);
        return pen.getImageData(0, 0, image.width, image.height);
      };
      const [a, b] = [await read(first), await read(second)];
      const [width, height] = [Math.min(a.width, b.width), Math.min(a.height, b.height)];
      const of = (image: ImageData, x: number, y: number, part: number) =>
        image.data[4 * (y * image.width + x) + part] ?? 0;
      const near = [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => [i, j] as const));
      /** The edge of a shape may be drawn between its colour and the one beside. */
      const among = (one: ImageData, other: ImageData, x: number, y: number) =>
        [0, 1, 2].every((part) => {
          const around = near.map(([i, j]) => of(other, x + i, y + j, part));
          const value = of(one, x, y, part);
          return value >= Math.min(...around) - 24 && value <= Math.max(...around) + 24;
        });
      let [different, count, ink] = [0, 0, 0];
      for (let y = 1; y < height - 1; y++)
        for (let x = 1; x < width - 1; x++) {
          count++;
          if (!among(a, b, x, y) || !among(b, a, x, y)) different++;
        }
      for (let top = 0; top + cell <= height; top += cell)
        for (let left = 0; left + cell <= width; left += cell)
          for (const part of [0, 1, 2]) {
            let sum = 0;
            for (let y = top; y < top + cell; y++)
              for (let x = left; x < left + cell; x++) sum += of(a, x, y, part) - of(b, x, y, part);
            ink = Math.max(ink, Math.abs(sum) / (255 * cell * cell));
          }
      return { pixels: different / count, ink };
    },
    [first, second, inPixels(5)] as const,
  );

type Spot = { x: number; y: number };
/**
 * Where the legend of a map shows its colours, in its order and in pixels of the whole block: `swatches`, then the
 * steps of its `ramp`.
 */
export const legendOf = (page: Page, id: string): Promise<{ swatches: Spot[]; ramp: Spot[] }> =>
  page.locator(`[data-block="${id}-decor"]`).evaluate((block, id) => {
    const whole = block.getBoundingClientRect();
    const map = document.querySelector(`[data-block="${id}"]`)?.getBoundingClientRect() ?? whole;
    const drawn = [...block.querySelectorAll('rect, circle, path')]
      .filter((one) => (one.getAttribute('fill') ?? 'none') !== 'none')
      .map((one) => one.getBoundingClientRect())
      .filter(({ left, top }) => top >= map.bottom || left >= map.right);
    // Each step goes on under the next ones.
    const isUnder = (one?: DOMRect, next?: DOMRect) =>
      !!one && !!next && next.left > one.left && Math.abs(next.right - one.right) < 0.1;
    const [swatches, ramp]: Spot[][] = [[], []];
    for (const [i, one] of drawn.entries()) {
      const next = drawn[i + 1];
      const right = isUnder(one, next) ? (next as DOMRect).left : one.right;
      const isStep = isUnder(one, next) || isUnder(drawn[i - 1], one);
      (isStep ? ramp : swatches)?.push({
        x: (one.left + right) / 2 - whole.left,
        y: (one.top + one.bottom) / 2 - whole.top,
      });
    }
    return { swatches: swatches ?? [], ramp: ramp ?? [] };
  }, id);

/** The colours of a picture at these places. */
export const coloursAt = (page: Page, base64: string, places: readonly Spot[]) =>
  page.evaluate(
    async ([base64, places]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
      const pen = new OffscreenCanvas(image.width, image.height).getContext('2d');
      pen?.drawImage(image, 0, 0);
      return places.map(({ x, y }) => [...(pen?.getImageData(x, y, 1, 1).data ?? [])].slice(0, 3));
    },
    [base64, places] as const,
  );

/** How many spots of a picture lean to this colour: smaller than a pixel or so, none has it whole. */
export const spotsOf = (page: Page, base64: string, color: readonly number[]) =>
  page.evaluate(
    async ([base64, color]) => {
      const image = await createImageBitmap(new Blob([Uint8Array.fromBase64(base64)]));
      const { width, height } = image;
      const pen = new OffscreenCanvas(width, height).getContext('2d') as OffscreenCanvasRenderingContext2D;
      pen.drawImage(image, 0, 0);
      const { data } = pen.getImageData(0, 0, width, height);
      const tint = (at: ArrayLike<number>, i: number) => {
        const parts = [0, 1, 2].map((part) => at[i + part] ?? 0);
        const mean = parts.reduce((sum, value) => sum + value, 0) / 3;
        return parts.map((value) => value - mean);
      };
      const wanted = tint(color, 0);
      const whole = wanted.reduce((sum, value) => sum + value * value, 0);
      const left = new Set<number>();
      for (let i = 0; i < width * height; i++)
        if (
          tint(data, 4 * i).reduce((sum, value, part) => sum + value * (wanted[part] ?? 0), 0) >
          0.3 * whole
        )
          left.add(i);
      let spots = 0;
      for (const first of left) {
        spots++;
        const near = [first];
        for (let i = near.pop(); i !== undefined; i = near.pop())
          if (left.delete(i)) near.push(i - 1, i + 1, i - width, i + width);
      }
      return spots;
    },
    [base64, color] as const,
  );
