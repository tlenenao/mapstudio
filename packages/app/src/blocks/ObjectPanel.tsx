import {
  type BlockOf,
  FORMATS,
  type Grid,
  type PageLayout,
  type PageTheme,
  type Rect,
} from '@mapstudio/core';
import type { ReactNode } from 'react';
import { blockOf } from '../editor/announce.ts';
import { resizeBlock, spanOf } from '../editor/placement.ts';
import type { EditorStore } from '../editor/store.ts';
import type { MapSession } from '../map/open.ts';
import { assetsOf } from '../page/assets.ts';
import type { Assets } from '../persistence/assets.ts';
import { texts } from '../texts.ts';
import { pageThemeOf } from '../theme.ts';
import { ImagePanel } from './ImagePanel.tsx';
import type { ObjectKind } from './objects.ts';
import { PictogramPanel } from './PictogramPanel.tsx';
import { QrPanel } from './QrPanel.tsx';
import { ShapePanel } from './ShapePanel.tsx';

export { firstIcon, insertObject, objectBlock } from './objects.ts';
export { NewQr } from './QrPanel.tsx';

type Size = Pick<Rect, 'width' | 'height'>;
export type ObjectSettings<T extends ObjectKind> = {
  block: BlockOf<T>;
  theme: PageTheme;
  auth: MapSession['auth'];
  assets: Pick<Assets, 'add'>;
  /** One step to undo. With `field`, what is done there in one go is one step. */
  edit: (recipe: (block: BlockOf<T>) => void, field?: string) => void;
  /** Changes when the text alternative is asked for: its field takes the focus. */
  describe: number;
  // On the page. Null: the block has no place.
  frame: Size | null;
  /** What gives it this size, or null when it would stay as it is. */
  resize: (
    size: Size,
    cells: (grid: Grid, size: Size) => { cols: number; rows: number },
  ) => (() => void) | null;
  // Dots per inch: less looks blurred.
  least: number;
};

/** Beside the page, for the pictogram, the image, the shape or the QR code that is selected. */
export function ObjectPanel({
  store,
  block,
  auth,
  layout,
  describe,
  logo,
}: {
  store: EditorStore;
  block: BlockOf<ObjectKind>;
  auth: MapSession['auth'];
  layout: PageLayout | undefined;
  describe: number;
  /** That of the organisation. */
  logo?: string | undefined;
}): ReactNode {
  const { change, history } = store.getState();
  const { definition } = history;
  const { id, type, placement } = block;
  const { actions } = texts.editor;
  const edit = (recipe: (block: never) => void, field?: string) =>
    change(
      actions.edit,
      (draft) => {
        const target = blockOf(draft, id);
        if (target?.type === type) recipe(target as never);
      },
      field && `block-${id}-${field}`,
    );
  const frame = layout?.rects[id] ?? null;
  const resize: ObjectSettings<'image'>['resize'] = (size, cells) => {
    if (placement.mode === 'free')
      return () =>
        change(actions.resize, (draft) => {
          const target = blockOf(draft, id);
          if (target?.placement.mode === 'free') Object.assign(target.placement.rect, size);
        });
    if (!layout || !frame) return null;
    const now = spanOf(layout.grid, frame);
    const next = cells(layout.grid, size);
    if (next.cols >= now.cols && next.rows >= now.rows) return null;
    return () => change(actions.resize, (draft) => resizeBlock(draft, id, next));
  };
  const shared = {
    ...{ auth, edit, describe, frame, resize, assets: assetsOf(auth) },
    theme: pageThemeOf(definition).theme,
    least: FORMATS[definition.parameters.format].medium === 'print' ? 200 : 96,
  };
  switch (block.type) {
    case 'pictogram':
      return <PictogramPanel {...shared} block={block} />;
    case 'image':
      return <ImagePanel {...shared} block={block} logo={logo} />;
    case 'shape':
      return <ShapePanel {...shared} block={block} />;
    case 'qr':
      return <QrPanel {...shared} block={block} />;
  }
}
