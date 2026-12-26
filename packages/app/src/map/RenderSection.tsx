import { hexOf, type MapSymbol } from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import { type ReactNode, useState } from 'react';
import { OnDemand } from '../OnDemand.tsx';
import { advancedTexts } from '../texts/map-advanced.ts';
import { panelTexts } from '../texts/map-panel.ts';
import { NumberField } from './Committed.tsx';
import styles from './map-panel.module.css';
import { Paint } from './Paint.tsx';
import { palettesFor, sizesOf } from './recipes.ts';
import { Check } from './StyleFields.tsx';
import type { MapSection } from './section.ts';
import {
  fade,
  follows,
  outlineOf,
  paint,
  resize,
  setOutline,
  sizeOf,
  symbolsOf,
  transparencyOf,
} from './symbols.ts';

const say = panelTexts.advanced;
const { symbols: texts, expert, refused } = advancedTexts;
// On demand: few people write a drawing by hand.
const loadExpert = () => import('./ExpertJson.tsx');

export function RenderSection(section: MapSection): ReactNode {
  const { layer, policy, settings } = section;
  const [isWriting, setWriting] = useState(false);
  const style = layer?.style ?? null;
  return (
    <details>
      <summary>{say.render}</summary>
      <div className={styles.group}>
        <p>{say.renders[!style ? 'original' : style.spec ? 'spec' : 'expert']}</p>
        <Symbols {...section} />
        <details onToggle={({ currentTarget }) => setWriting(currentTarget.open)}>
          <summary>{expert.title}</summary>
          {!(policy?.expert ?? settings.maps.freeColors) ? (
            <p>{expert.notAllowed}</p>
          ) : (
            isWriting && (
              <OnDemand load={loadExpert} notLoaded={expert.notLoaded}>
                {({ ExpertJson }) => <ExpertJson {...section} />}
              </OnDemand>
            )
          )}
        </details>
      </div>
    </details>
  );
}

/** One symbol at a time. Only the drawing changes: the settings that made it stay. */
function Symbols({ layer, policy, settings, theme, judge, onChange }: MapSection): ReactNode {
  const [at, setAt] = useState(0);
  const [isRefused, setRefused] = useState(false);
  const style = layer?.style;
  if (!style) return <p>{texts.none}</p>;
  const { renderer, spec } = style;
  const all = symbolsOf(renderer);
  const i = at < all.length ? at : 0;
  const symbol = all[i]?.symbol;
  if (!symbol) return <p>{texts.whole}</p>;

  const change = (recipe: (symbol: MapSymbol) => void) => {
    const next = structuredClone(style);
    recipe(symbolsOf(next.renderer)[i]?.symbol as MapSymbol);
    // Without settings, nothing would draw it again.
    next.edited = spec !== null;
    const isKept = judge({ style: next }) === undefined;
    setRefused(!isKept);
    if (isKept)
      onChange(panelTexts.steps.style, (setting) => {
        setting.style = next;
      });
  };
  const allowed = { policy, freeColors: settings.maps.freeColors };
  const isFree = palettesFor('single', allowed).includes('custom');
  // A list of palettes without chosen colours: those of the palette, and no other.
  const mayPaint = isFree || !policy?.palettes || policy.palettes.includes('custom');
  const isColored = !follows(renderer, 'colorInfo');
  const size = follows(renderer, 'sizeInfo') ? null : sizeOf(symbol);
  const outline = outlineOf(symbol);
  return (
    <>
      {all.length > 1 && (
        <Select
          label={texts.which}
          value={`${i}`}
          options={all.map(({ label }, i) => ({ value: `${i}`, label: label || texts.unnamed }))}
          onChange={(value) => setAt(Number(value))}
        />
      )}
      {isRefused && (
        <p className={styles.alert} role="alert">
          {refused}
        </p>
      )}
      {(!isColored || (size === null && symbol.type !== 'esriSFS')) && <p>{texts.follows}</p>}
      {!mayPaint && <p>{texts.fixedColors}</p>}
      {isColored && mayPaint && (
        <Paint
          {...{ isFree, theme }}
          label={texts.color}
          value={hexOf(symbol.color ?? [0, 0, 0])}
          onChange={(hex) => change((symbol) => paint(symbol, hex))}
        />
      )}
      {!follows(renderer, 'transparencyInfo') && symbol.color && (
        <NumberField
          label={texts.transparency}
          value={transparencyOf(symbol)}
          min={0}
          max={100}
          onCommit={(percent) => change((symbol) => fade(symbol, percent))}
        />
      )}
      {size !== null && (
        <NumberField
          label={symbol.type === 'esriSLS' ? texts.width : texts.size}
          value={size}
          {...sizesOf(policy)}
          onCommit={(points) => change((symbol) => resize(symbol, points))}
        />
      )}
      {symbol.type !== 'esriSLS' && (
        <Check
          label={texts.outline}
          isOn={outline !== null}
          onChange={(isOn) =>
            change((symbol) => setOutline(symbol, isOn ? { color: theme.colors.muted, width: 0.5 } : null))
          }
        />
      )}
      {outline && (
        <>
          {mayPaint && (
            <Paint
              {...{ isFree, theme }}
              label={texts.outlineColor}
              value={outline.color}
              onChange={(color) => change((symbol) => setOutline(symbol, { ...outline, color }))}
            />
          )}
          <NumberField
            label={texts.outlineWidth}
            value={outline.width}
            min={0.25}
            max={10}
            onCommit={(width) => change((symbol) => setOutline(symbol, { ...outline, width }))}
          />
        </>
      )}
      {spec && <p>{texts.edited}</p>}
    </>
  );
}
