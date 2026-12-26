import type { ComputedDocument } from '@mapstudio/core';
import { useEffect, useRef } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { type Layer, layersOf } from '../page/layers.ts';
import { PageView } from '../page/PageView.tsx';
import { printerSheet } from '../page/printer-sheet.tsx';

// Only opened by the renderer, whose `printPage` says what `window` holds and paints the sheet.
// No text of the interface here: this page is printed.
export default function Render() {
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    // That of the interface would cover the sheet.
    document.body.style.background = 'none';
    let failure: { error: unknown } | null = null;
    // Its own root, to be told of a failure: React would leave an empty page, and the export would print it.
    const root = createRoot(main.current as HTMLElement, {
      onUncaughtError: (error) => {
        failure = { error };
      },
    });
    const draw = async (computed: ComputedDocument, layer?: Layer, marks = 0) => {
      failure = null;
      // The application stops such an export. Printed, the block would be over both maps, without a word.
      const conflicts = layer ? computed.pages.flatMap((page) => layersOf(page).conflicts) : [];
      if (conflicts.length > 0) throw new Error(`Between two maps: ${conflicts.join(', ')}`);
      const blocks = computed.pages.flatMap((page) => page.blocks);
      const drawings = new Map(
        blocks.flatMap(({ id, content }) => {
          const file = content.kind === 'map' && computed.files.find((file) => file.id === content.files.svg);
          if (!file) return [];
          // Never released: the page goes with its export.
          const bytes = new Blob([Uint8Array.fromBase64(file.base64)], { type: file.type });
          return [[id, URL.createObjectURL(bytes)] as const];
        }),
      );
      flushSync(() =>
        root.render(
          computed.pages.map((page, i) => (
            <PageView
              key={i}
              page={page}
              document={computed}
              number={i + 1}
              edges="trim"
              {...(marks > 0 && printerSheet(page, computed, marks))}
              // The layer above is laid over it.
              {...(layer === 'above' && { under: null })}
              printing
              layer={layer}
              drawings={drawings}
            />
          )),
        ),
      );
      if (failure) throw (failure as { error: unknown }).error;
      // The layout asks for the fonts: before it, none is awaited.
      main.current?.getBoundingClientRect();
      await document.fonts.ready;
      for (const image of main.current?.querySelectorAll('img') ?? []) {
        const isDrawn = await image.decode().then(
          () => true,
          () => false,
        );
        if (!isDrawn) return image.closest<HTMLElement>('[data-block]')?.dataset.block;
      }
      return undefined;
    };
    window.mapstudioRender = (computed, layer, marks) => {
      window.mapstudioReady = draw(computed, layer, marks);
    };
    // On demand: an export only draws what is already composed.
    window.mapstudioCompose = async (request) =>
      (await import('../page/compose-request.ts')).composeRequest(request);
  }, []);
  return <main ref={main} />;
}
