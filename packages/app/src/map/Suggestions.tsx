import {
  type LayerFacts,
  type PageTheme,
  resolve,
  type StyleSpec,
  type SuggestContext,
  type SvgNode,
  sampleOf,
  suggest,
  thumbnail,
} from '@mapstudio/core';
import { type ReactNode, useEffect, useState } from 'react';
import { Choice } from '../blocks/Choice.tsx';
import choices from '../blocks/choices.module.css';
import { whenIdle } from '../idle.ts';
import { decimal } from '../numbers.ts';
import { Drawing } from '../page/Drawing.tsx';
import { panelTexts } from '../texts/map-panel.ts';
import { VARYING } from './recipes.ts';

const { suggestions: say, types, methods, settings } = panelTexts;

function Thumbnail({ spec, layer, theme }: { spec: StyleSpec; layer: LayerFacts; theme: PageTheme }) {
  const [drawing, setDrawing] = useState<SvgNode | null>(null);
  useEffect(
    () => whenIdle(() => setDrawing(thumbnail(resolve(spec, sampleOf(spec), layer, theme), layer, theme))),
    [spec, layer, theme],
  );
  return <span className={choices.thumbnail}>{drawing && <Drawing node={drawing} alt={null} />}</span>;
}

/** What tells an offer from another one of the same type. */
function noteOf({ type, method, classes, size, opacity, outline }: StyleSpec, { geometry }: LayerFacts) {
  if (type === 'classes') return `${methods[method]}, ${settings.count(classes)}`;
  const isVarying = VARYING.includes(type);
  return [
    isVarying && say.points(`${decimal(size.min)}–${decimal(size.max)}`),
    !isVarying && geometry !== 'polygon' && type !== 'heatmap' && say.points(decimal(size.min)),
    type !== 'gradient' && geometry === 'polygon' && !isVarying && outline
      ? say.outline(decimal(outline.width))
      : '',
    opacity < 1 && say.opaque(Math.round(100 * opacity)),
  ]
    .filter(Boolean)
    .join(', ');
}

/** Never in the task of a gesture: the first ones take as long as a dropped image. */
export function Suggestions({
  layer,
  field,
  context,
  spec: now,
  onChoose,
}: {
  layer: LayerFacts;
  field: string | null;
  /** The same one until it changes. */
  context: SuggestContext;
  /** Of the style shown. */
  spec: StyleSpec | null;
  onChoose: (spec: StyleSpec, name: string) => void;
}): ReactNode {
  const [offers, setOffers] = useState<StyleSpec[] | null>(null);
  useEffect(() => {
    setOffers(null);
    return whenIdle(() => setOffers(suggest(layer, field, context)));
  }, [layer, field, context]);
  if (!offers) return <p>{say.preparing}</p>;
  if (offers.length === 0) return <p>{say.none}</p>;
  const nameOf = ({ type }: StyleSpec, i: number) => {
    const alike = offers.filter((one) => one.type === type).length;
    const rank = offers.slice(0, i + 1).filter((one) => one.type === type).length;
    return alike > 1 ? `${types[type]} ${rank}` : types[type];
  };
  return (
    <div className={choices.fields}>
      <p className={choices.note}>{say.examples}</p>
      {offers.map((spec, i) => (
        <Choice
          key={JSON.stringify(spec)}
          name={nameOf(spec, i)}
          note={noteOf(spec, layer)}
          isRefused={false}
          isChosen={JSON.stringify(spec) === JSON.stringify(now)}
          onChoose={() => onChoose(spec, nameOf(spec, i))}
          picture={<Thumbnail spec={spec} layer={layer} theme={context.theme} />}
        />
      ))}
    </div>
  );
}
