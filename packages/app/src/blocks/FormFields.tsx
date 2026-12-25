import {
  type BlockOf,
  type ChartKind,
  type DrawContext,
  type Indicator,
  missingCharts,
  questionOf,
  renderChart,
  type SvgNode,
} from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { type BlockData, chartInputOf, type Loaded, shownIn } from '../data/bindings.ts';
import type { Space } from '../page/content.ts';
import { Drawing } from '../page/Drawing.tsx';
import { chartTexts as say } from '../texts/charts.ts';
import { texts } from '../texts.ts';
import { type Advice, adviceFor, askAgain, type OfPage, obstacleTo, QUESTIONS } from './advice.ts';
import styles from './choices.module.css';
import type { Edit } from './DataFields.tsx';
import { refOf } from './data-blocks.ts';
import { Choice } from './QuestionPicker.tsx';

/** How a block is drawn on the page, once its last change is there. The same function for the life of the screen. */
export type SpaceOf = (id: string) => Promise<Space | undefined>;

const SIZE = { width: 45, height: 30 };
// One drawing at a time, each in its own idle moment: the page answers between two of them.
const whenIdle = (draw: () => void): (() => void) => {
  // Safari has none.
  if (!('requestIdleCallback' in window)) {
    const timer = setTimeout(draw, 50);
    return () => clearTimeout(timer);
  }
  const handle = requestIdleCallback(draw);
  return () => cancelIdleCallback(handle);
};

/** The block as it would be in this form. Its frame is there at once, and its drawing when nothing else waits. */
function Thumbnail({
  id,
  kind,
  loaded,
  options,
  look,
  spaceOf,
}: {
  id: string;
  kind: ChartKind;
  loaded: Loaded | undefined;
  /** As JSON: a change elsewhere in the block draws nothing again. */
  options: string;
  /** What changes the colours of the page. */
  look: string;
  spaceOf: SpaceOf;
}): ReactNode {
  const [drawing, setDrawing] = useState<SvgNode | null>(null);
  useEffect(() => {
    if (!loaded) return;
    let stop = () => {};
    let mounted = true;
    const draw = (space: Space | undefined) => {
      if (!mounted || !space) return;
      stop = whenIdle(() => {
        const context: DrawContext = { ...space.context, size: SIZE, body: 7 };
        setDrawing(renderChart(kind, chartInputOf(loaded, JSON.parse(options)), context));
      });
    };
    // Without a page there is nothing to imitate: the name of the form is enough.
    spaceOf(id).then(draw, () => {});
    return () => {
      mounted = false;
      stop();
    };
    // `look` is read through the page.
  }, [id, kind, loaded, options, look, spaceOf]);
  return <span className={styles.thumbnail}>{drawing && <Drawing node={drawing} alt={null} />}</span>;
}

/** What the chart tells, then the forms that can tell it. */
export function FormFields({
  block,
  data,
  indicators,
  page,
  look,
  spaceOf,
  edit,
}: {
  block: BlockOf<'chart'>;
  data: BlockData | null;
  indicators: readonly Indicator[];
  page: OfPage;
  look: string;
  spaceOf: SpaceOf;
  edit: Edit;
}): ReactNode {
  const id = useId();
  const [isOpen, setOpen] = useState(false);
  const { kind, options, data: binding } = block;
  const ready = data?.status === 'ready' ? data.loaded : undefined;
  // While the next data load, the forms stay those of the last ones.
  const loaded = shownIn(data);
  const question = questionOf(kind);
  const indicator =
    binding.from === 'catalogue'
      ? indicators.find((one) => refOf(one) === binding.request.indicator)
      : undefined;
  const advice = useMemo(
    () => (question ? adviceFor(question, { data: binding, options }, loaded) : []),
    [question, binding, options, loaded],
  );
  // The annotations have no room there, and are what is typed the most.
  const drawn = JSON.stringify(kind === 'timeline' ? options : { ...options, annotations: [] });
  const show = ({ kind: form, problem }: Advice) => (
    <li key={form}>
      <Choice
        name={texts.blocks.kinds[form]}
        note={
          !problem
            ? ''
            : form === 'bullet' && problem === 'needs-reference'
              ? say.noLevel
              : say.refused[problem]
        }
        isRefused={problem !== null && form !== kind}
        isChosen={form === kind}
        onChoose={() =>
          edit((block) => {
            if (block.type === 'chart') block.kind = form;
          })
        }
        picture={
          problem ? undefined : (
            <Thumbnail {...{ id: block.id, kind: form, loaded, options: drawn, look, spaceOf }} />
          )
        }
      />
    </li>
  );
  // The chosen form is always there, even when another one was found in the whole list.
  const first = advice.slice(0, 3);
  const chosen = advice.find((one) => one.kind === kind);
  if (chosen && !first.includes(chosen)) first[2] = chosen;

  const asked = QUESTIONS.filter((one) => one !== 'detail' && (one !== 'how-much' || question === one));
  const obstacles = indicator
    ? asked.flatMap((one) => {
        const obstacle = one === question ? null : obstacleTo(one, indicator);
        return obstacle ? [{ question: one, obstacle }] : [];
      })
    : [];
  return (
    <>
      {question && (
        <Select
          label={say.question}
          value={question}
          options={asked.flatMap((one) =>
            one === 'detail'
              ? []
              : [
                  {
                    value: one,
                    label: say.questions[one],
                    isDisabled:
                      one !== question && (!indicator || obstacles.some((it) => it.question === one)),
                  },
                ],
          )}
          onChange={(next) => {
            if (!indicator || next === question) return;
            edit((block) => {
              if (block.type === 'chart') askAgain(block, next, indicator, page, ready);
            });
          }}
          description={
            indicator
              ? obstacles
                  .map((it) => say.impossible(say.questions[it.question], say.obstacles[it.obstacle]))
                  .join('\n')
              : say.unread
          }
        />
      )}
      {!question && (
        // Its file did not come, or it is not delivered: nothing says what it answers.
        <p>{`${texts.blocks.kinds[kind]}. ${say.refused[missingCharts().includes(kind) ? 'not-loaded' : 'unavailable']}`}</p>
      )}
      {first.length > 0 && (
        <div>
          <h3 id={id} className={styles.label}>
            {say.forms}
          </h3>
          <ul className={styles.forms} aria-labelledby={id}>
            {first.map(show)}
          </ul>
        </div>
      )}
      <details className={styles.all} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>{say.allForms}</summary>
        {isOpen && <AllForms {...{ block, loaded, show }} />}
      </details>
    </>
  );
}

/** Each question with its forms, those that cannot be drawn too. */
function AllForms({
  block,
  loaded,
  show,
}: {
  block: BlockOf<'chart'>;
  loaded: Loaded | undefined;
  show: (advice: Advice) => ReactNode;
}): ReactNode {
  const id = useId();
  return (
    <div className={styles.forms}>
      {QUESTIONS.flatMap((question) => {
        const advice = question === 'detail' ? [] : adviceFor(question, block, loaded);
        if (advice.length === 0) return [];
        return [
          <div key={question}>
            <h4 id={`${id}-${question}`} className={styles.label}>
              {say.questions[question]}
            </h4>
            <ul className={styles.forms} aria-labelledby={`${id}-${question}`}>
              {advice.map(show)}
            </ul>
          </div>,
        ];
      })}
    </div>
  );
}
