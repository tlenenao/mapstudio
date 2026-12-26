import type { SvgNode } from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import { type KeyboardEvent, type PointerEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { FileEntry } from '../FileEntry.tsx';
import { Drawing } from '../page/Drawing.tsx';
import { assetIn, boxOfDrawing } from '../page/objects.ts';
import { cutOf, densityOf, ImageRefusal, preparedImage } from '../page/pixels.ts';
import { ApiFailure } from '../persistence/api.ts';
import { objectTexts } from '../texts/objects.ts';
import { AltFields } from './AltFields.tsx';
import type { ObjectSettings } from './ObjectPanel.tsx';
import styles from './objects.module.css';
import { between, cellsFor, filling, moved, resized, zoomed } from './objects.ts';

const say = objectTexts.image;
type Crop = ObjectSettings<'image'>['block']['crop'];
type Size = { width: number; height: number };
const WHOLE: Crop = { x: 0, y: 0, width: 1, height: 1 };
const TONES = [
  { value: 'original' as const, label: say.tones.original },
  { value: 'monochrome' as const, label: say.tones.monochrome },
];
const ACCEPT = 'image/png,image/jpeg,image/webp,image/svg+xml,.svg';

/** A refusal that is said as it is. */
class Said extends Error {}
/** What is sent of a file, and what is said of it. */
async function readImage(file: File): Promise<{ asset: Blob | SvgNode; note: string }> {
  // A drawing is known by its name or its type, and never shown as a file.
  if (file.type !== 'image/svg+xml' && !/\.svg$/i.test(file.name))
    return { asset: await preparedImage(file), note: '' };
  // On demand: most images are photographs.
  const { readSvg } = await import('./svg-file.ts').catch(() => {
    throw new Said(say.failures.offline);
  });
  const read = readSvg(await file.text());
  if ('problem' in read) throw new Said(say.drawing[read.problem]);
  return { asset: read.drawing, note: read.ignored.length > 0 ? say.ignored : '' };
}
function whyNot(error: unknown): string {
  if (error instanceof Said) return error.message;
  if (error instanceof ImageRefusal) return error.code === 'too-large' ? say.tooLarge : say.unreadable;
  if (!(error instanceof ApiFailure)) return say.unreadable;
  return Object.hasOwn(say.failures, error.code)
    ? say.failures[error.code as keyof typeof say.failures]
    : say.refused;
}
// The service takes one at a time from each person.
let queue: Promise<unknown> = Promise.resolve();

const percent = (share: number) => Math.round(share * 100);
/** The whole image, and what is kept of it. */
function Cropper({
  source,
  crop,
  onCrop,
  onSize,
}: {
  source: Blob | SvgNode;
  crop: Crop;
  onCrop: (crop: Crop, field?: string) => void;
  // Of the whole image, in its own units.
  onSize: (size: Size) => void;
}): ReactNode {
  const area = useRef<HTMLDivElement>(null);
  const [address, setAddress] = useState<string>();
  // While the pointer draws: the page changes once, at the end.
  const [drawn, setDrawn] = useState<Crop | null>(null);
  // Not in the state: the release may come before the move is drawn.
  const start = useRef<{ x: number; y: number; crop: Crop | null; hasMoved: boolean } | null>(null);
  useEffect(() => {
    if (!(source instanceof Blob)) {
      const { width, height } = boxOfDrawing(source);
      onSize({ width, height });
      return;
    }
    const url = URL.createObjectURL(source);
    setAddress(url);
    return () => URL.revokeObjectURL(url);
  }, [source, onSize]);
  const at = ({ clientX, clientY }: PointerEvent) => {
    const { left, top, width, height } = (area.current as HTMLDivElement).getBoundingClientRect();
    return { x: (clientX - left) / width, y: (clientY - top) / height };
  };
  const drag = (event: PointerEvent): Crop | null => {
    const from = start.current;
    if (!from) return null;
    const { x, y } = at(event);
    return from.crop ? moved(from.crop, x - from.x, y - from.y) : between(from.x, from.y, x, y);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = 0.01;
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    const [dx, dy] = arrow ?? [0, 0];
    const next = arrow
      ? (event.shiftKey ? resized : moved)(crop, (dx as number) * step, (dy as number) * step)
      : ['+', '='].includes(event.key)
        ? zoomed(crop, 0.9)
        : event.key === '-'
          ? zoomed(crop, 1 / 0.9)
          : null;
    if (!next) return;
    event.preventDefault();
    onCrop(next, 'crop');
  };
  const { x, y, width, height } = drawn ?? crop;
  const isWhole = width === 1 && height === 1;
  return (
    // An application: a screen reader leaves it the arrows.
    <div
      ref={area}
      role="application"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: it takes the keys.
      tabIndex={0}
      aria-label={`${say.crop}. ${say.cropped(percent(width), percent(height))}`}
      className={styles.cropper}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        const point = at(event);
        const isInside =
          point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height && !isWhole;
        start.current = { ...point, crop: isInside ? crop : null, hasMoved: false };
      }}
      onPointerMove={(event) => {
        if (!start.current) return;
        start.current.hasMoved = true;
        setDrawn(drag(event));
      }}
      onPointerUp={(event) => {
        const next = start.current?.hasMoved ? drag(event) : null;
        start.current = null;
        setDrawn(null);
        // A press without a move is not a crop.
        if (next) onCrop(next);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDrawn(null);
      }}
    >
      {source instanceof Blob ? (
        address && (
          <img
            src={address}
            alt=""
            onLoad={({ currentTarget }) =>
              onSize({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })
            }
          />
        )
      ) : (
        <Drawing node={source} alt={null} />
      )}
      {!isWhole && (
        <div
          className={styles.crop}
          style={{
            ...{
              left: `${x * 100}%`,
              top: `${y * 100}%`,
              width: `${width * 100}%`,
              height: `${height * 100}%`,
            },
          }}
        />
      )}
    </div>
  );
}

export function ImagePanel(settings: ObjectSettings<'image'>): ReactNode {
  const { block, auth, edit, assets, frame, resize, least } = settings;
  const { asset, crop } = block;
  const [isBusy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const [size, setSize] = useState<Size | null>(null);
  const source = asset === null ? null : assetIn(auth, asset);
  const send = async (file: File) => {
    setBusy(true);
    setFailure('');
    setMessage(say.sending);
    try {
      const { asset: sent, note } = await readImage(file);
      const adding = queue.then(() => assets.add(sent));
      queue = adding.catch(() => {});
      const { id } = await adding;
      // Another block may be selected by now: it is this one that takes it. One step to undo.
      edit((target) => {
        Object.assign(target, { asset: id, crop: WHOLE });
      });
      setMessage(note || say.sent);
    } catch (error) {
      setMessage('');
      setFailure(whyNot(error));
    }
    setBusy(false);
  };
  const onCrop = (next: Crop, field?: string) =>
    edit((target) => {
      target.crop = next;
    }, field);
  const density =
    source instanceof Blob && size && frame ? densityOf(cutOf(size, crop, frame).from, frame) : null;
  const scale = density !== null && density < least ? density / least : null;
  // Null: the smallest it can be on this grid.
  const smaller =
    scale !== null && frame
      ? resize({ width: frame.width * scale, height: frame.height * scale }, cellsFor)
      : null;
  return (
    <>
      <FileEntry
        label={asset === null ? say.choose : say.replace}
        hint={`${say.kinds} ${objectTexts.file.drop}`}
        accept={ACCEPT}
        isBusy={isBusy}
        onFile={(file) => void send(file)}
      />
      {/* Always there: a region added with its text may not be announced. */}
      <p role="status">{message}</p>
      {failure && <p role="alert">{failure}</p>}
      {source && (
        <>
          <Cropper key={asset} source={source} crop={crop} onCrop={onCrop} onSize={setSize} />
          <p>{say.cropHint}</p>
          <div className={styles.tools}>
            <Button onPress={() => onCrop(zoomed(crop, 0.9), 'crop')}>{say.closer}</Button>
            <Button onPress={() => onCrop(zoomed(crop, 1 / 0.9), 'crop')}>{say.wider}</Button>
            {size && frame && <Button onPress={() => onCrop(filling(size, frame, WHOLE))}>{say.fill}</Button>}
            <Button onPress={() => onCrop(WHOLE)}>{say.whole}</Button>
          </div>
          {smaller && <Button onPress={smaller}>{say.reduce}</Button>}
          <Select
            label={say.tone}
            value={block.tone}
            options={TONES}
            onChange={(tone) =>
              edit((target) => {
                target.tone = tone;
              })
            }
          />
        </>
      )}
      <AltFields {...settings} />
    </>
  );
}
