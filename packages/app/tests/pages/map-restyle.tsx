// Two maps, the legend of one layer and a block to drag. The definition has no place for the style of a layer yet:
// this page keeps it, with its own undo, as the editor will.
import {
  type BlockOf,
  DEFAULT_THEME,
  type LayerSetting,
  layerSettingSchema,
  neutralLayer,
  neutralSpec,
  newMapBlock,
  type Palette,
  type ProtectedLayer,
  policyProblems,
  type StyleSpec,
} from '@mapstudio/core';
import { type PointerEvent, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { createCalm } from '../../src/map/calm.ts';
import { LiveMap } from '../../src/map/LiveMap.tsx';
import { createLive, type Live } from '../../src/map/live.ts';
import { createRestyle } from '../../src/map/restyle.ts';
import { mapStyleTexts, whyNotStyled } from '../../src/texts/map-style.ts';
import { signIn, start } from './person.ts';
import '../../../ui/src/tokens.css';

type Kept = { setting: LayerSetting };
let now: Kept | null = null;
const past: (Kept | null)[] = [];
const undone = new Set<() => void>();
const listeners = new Set<() => void>();
const tell = () => {
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** When each redraw of a map began and ended. */
const drawings: { from: number; to: number }[] = [];
let held: readonly ProtectedLayer[] = [];
const calm = createCalm(document, () => performance.now());
const loaded = () => import('@mapstudio/map');
const live = createLive({
  calm,
  maps: {
    async openMap(...given) {
      const map = await (await loaded()).openMap(...given);
      facts = map.layers().find(({ key }) => key === 'zones') ?? facts;
      const update = map.update.bind(map);
      map.update = async (...next) => {
        const drawing = { from: performance.now(), to: 0 };
        drawings.push(drawing);
        await update(...next);
        drawing.to = performance.now();
      };
      return map;
    },
  },
});
let facts: Parameters<Parameters<typeof createRestyle>[0]['mayRead']>[0] | undefined;
const restyle = createRestyle({
  ...{ live, calm, theme: () => DEFAULT_THEME },
  statisticsOf: async (...given) => (await loaded()).statisticsOf(...given),
  forgetStatistics: () => void loaded().then(({ forgetStatistics }) => forgetStatistics()),
  mayRead: (layer) =>
    policyProblems({ setting: neutralLayer(layer.key, layer.url), facts: layer }, [], {
      ...{ freeColors: true, labelFonts: [], protectedLayers: held },
    }).length === 0,
  styles: {
    facts: () => facts,
    get: () => now?.setting.style ?? null,
    set(_, key, style) {
      past.push(now);
      // What the definition will take, and nothing else.
      now = { setting: layerSettingSchema.parse({ ...neutralLayer(key, facts?.url ?? null), style }) };
      tell();
    },
    onUndo(listener) {
      undone.add(listener);
      return () => void undone.delete(listener);
    },
  },
});
function undo(): void {
  if (past.length > 0) now = past.pop() ?? null;
  for (const listener of undone) listener();
  tell();
}
// The blocks of this page hold no layer.
const withLayers: Live = {
  ...live,
  show: ((id: string, places, wanted, zoom) =>
    live.show(
      id,
      places as never,
      wanted && { ...wanted, layers: id === 'one' && now ? [now.setting] : [] },
      zoom as number,
    )) as Live['show'],
};

const block = (id: string, webmap: string): BlockOf<'map'> => ({
  ...newMapBlock(id, { mode: 'grid', slot: 'main', order: 0, span: null }, webmap),
  ...{ alt: id, extent: { x: -4_000_000, y: 5_000_000, wkid: 3857, scale: 200_000 } },
});
const RECT = { x: 0, y: 0, width: 120, height: 80 };
const PALETTES: readonly Palette[] = [
  { kind: 'sequential', reversed: false },
  { kind: 'sequential', reversed: true },
  { kind: 'custom', colors: ['#1b4965', '#2f6690', '#5fa8d3', '#9bc1bc', '#e6b89c'] },
];
const METHODS = ['natural-breaks', 'quantile', 'equal-interval'] as const;

function Note() {
  const [at, setAt] = useState({ x: 0, y: 0 });
  const move = ({ buttons, movementX, movementY }: PointerEvent) => {
    if (buttons) setAt(({ x, y }) => ({ x: x + movementX, y: y + movementY }));
  };
  return (
    <div
      data-note
      onPointerDown={({ currentTarget, pointerId }) => currentTarget.setPointerCapture(pointerId)}
      onPointerMove={move}
      style={{ width: 120, padding: 8, background: '#ffffff', transform: `translate(${at.x}px, ${at.y}px)` }}
    >
      Une note
    </div>
  );
}
function Demo({ webmaps }: { webmaps: readonly [string, string] }) {
  const kept = useSyncExternalStore(subscribe, () => now);
  const waiting = useSyncExternalStore(restyle.subscribe, () => restyle.waitingOf('one', 'zones'));
  const [says, setSays] = useState('');
  const choose = (change: (spec: StyleSpec) => void) => {
    setSays('');
    restyle.restyle('one', 'zones', change, NEVER).catch((error) => setSays(whyNotStyled(error)));
  };
  const spec = waiting?.spec ?? kept?.setting.style?.spec;
  const renderer = kept?.setting.style?.renderer;
  return (
    <>
      <fieldset>
        <legend>Style</legend>
        <button
          type="button"
          onClick={() =>
            choose((spec) => Object.assign(spec, { ...neutralSpec('classes'), field: 'repairs' }))
          }
        >
          Classes
        </button>
        <button
          type="button"
          aria-pressed={spec?.palette.kind === 'sequential' && spec.palette.reversed}
          onClick={() =>
            choose((spec) => {
              const reversed = spec.palette.kind === 'sequential' && !spec.palette.reversed;
              spec.palette = { kind: 'sequential', reversed };
            })
          }
        >
          Inverser
        </button>
        <button
          type="button"
          onClick={() =>
            choose((spec) => {
              const at = PALETTES.findIndex((one) => JSON.stringify(one) === JSON.stringify(spec.palette));
              spec.palette = PALETTES[(at + 1) % PALETTES.length] as Palette;
            })
          }
        >
          Palette suivante
        </button>
        {METHODS.map((method) => (
          <button
            key={method}
            type="button"
            aria-pressed={spec?.method === method}
            onClick={() =>
              choose((spec) => {
                spec.method = method;
              })
            }
          >
            {method}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            restyle.refresh('one', 'zones', NEVER).then(
              (isNew) => setSays(isNew ? 'Actualisé' : 'Rien de nouveau'),
              (error) => setSays(whyNotStyled(error)),
            );
          }}
        >
          Actualiser
        </button>
        <button type="button" onClick={undo}>
          Annuler
        </button>
      </fieldset>
      <p role="status">{waiting?.isLong ? mapStyleTexts.computing : says}</p>
      <ol style={{ display: 'flex', height: 20 }}>
        {renderer?.type === 'classBreaks' &&
          renderer.classBreakInfos.map(({ classMaxValue, symbol }) => (
            <li key={classMaxValue} data-color={`${symbol.color}`}>
              {classMaxValue}
            </li>
          ))}
      </ol>
      <Note />
      <div style={{ display: 'flex' }}>
        {webmaps.map((webmap, i) => (
          <div key={webmap} style={{ position: 'relative', width: '120mm', height: '80mm' }}>
            <LiveMap
              live={withLayers}
              block={block(i === 0 ? 'one' : 'two', webmap)}
              rect={RECT}
              alt={null}
              extent={undefined}
              where={{}}
              local={null}
              background="#ffffff"
              zoom={1}
              onDone={() => {}}
            />
          </div>
        ))}
      </div>
    </>
  );
}
const NEVER = new AbortController().signal;

const restylePage = {
  async open(webmaps: [string, string]): Promise<void> {
    await signIn();
    await start();
    createRoot(document.getElementById('root') as HTMLElement).render(<Demo webmaps={webmaps} />);
    // `LiveMap` has shown them by then.
    await new Promise((resolve) => setTimeout(resolve, 100));
    // The one that is styled is the last one chosen.
    for (const id of ['two', 'one']) await live.activate(id);
  },
  drawings: () => drawings,
  steps: () => past.length,
  style: () => now?.setting.style ?? null,
  hide: (layers: readonly ProtectedLayer[]) => {
    held = layers;
  },
};
export type RestylePage = typeof restylePage;
Object.assign(window, { restylePage });
