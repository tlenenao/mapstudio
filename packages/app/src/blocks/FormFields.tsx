import {
  type BlockOf,
  type ChartKind,
  type ChartProblem,
  chartRefusal,
  type DrawContext,
  type Indicator,
  missingCharts,
  pictureOf,
  questionOf,
  type SvgNode,
} from '@mapstudio/core';
import { Button, Select } from '@mapstudio/ui';
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { type BlockData, chartInputOf, type Loaded, shownIn } from '../data/bindings.ts';
import type { Space } from '../page/content.ts';
import { Drawing } from '../page/Drawing.tsx';
import { chartTexts as say } from '../texts/charts.ts';
import { sentence, texts } from '../texts.ts';
import {
  type Advice,
  type Answers,
  adviceFor,
  changeQuestion,
  draw,
  type OfPage,
  obstacleTo,
  pageFor,
  QUESTIONS,
} from './advice.ts';
import styles from './choices.module.css';
import type { SettingsProps } from './DataFields.tsx';
import { refOf } from './data-blocks.ts';
import { Choice } from './QuestionPicker.tsx';
import { reasonOf } from './reasons.ts';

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
  isLate,
  options,
  look,
  spaceOf,
}: {
  id: string;
  kind: ChartKind;
  loaded: Loaded | undefined;
  /** The page shows its last data in pale colours, until the next ones are there. */
  isLate: boolean;
  /** As JSON: a change elsewhere in the block draws nothing again. */
  options: string;
  /** What changes the colours of the page. */
  look: string;
  spaceOf: SpaceOf;
}): ReactNode {
  const [drawing, setDrawing] = useState<SvgNode | null>(null);
  useEffect(() => {
    if (!loaded || isLate) return;
    let mounted = true;
    const draw = (space: Space | undefined, scale = 1) => {
      if (!mounted || !space) return;
      // Some forms need more room for the same words: a larger frame, seen from further.
      const size = { width: SIZE.width * scale, height: SIZE.height * scale };
      const context: DrawContext = { ...space.context, size, body: 7 };
      stop = whenIdle(() => {
        const node = pictureOf(kind, chartInputOf(loaded, JSON.parse(options)), context);
        if (node || scale > 3) setDrawing(node);
        else draw(space, scale * 2);
      });
    };
    // Not at once: the page is only asked for these data after this effect, and would answer with the last ones.
    // Without a page there is nothing to imitate: the name of the form is enough.
    let stop = whenIdle(() => void spaceOf(id).then(draw, () => {}));
    return () => {
      mounted = false;
      stop();
    };
    // `look` is read through the page.
  }, [id, kind, loaded, isLate, options, look, spaceOf]);
  return <span className={styles.thumbnail}>{drawing && <Drawing node={drawing} alt={null} />}</span>;
}

/** Never the real contours: hundreds of them would not be seen there, and are not read before a map is chosen. */
const MapPicture = ({ isLocator }: { isLocator: boolean }): ReactNode => (
  <span className={styles.thumbnail}>
    <svg viewBox="0 0 45 30" aria-hidden="true" fill="currentColor" stroke="var(--ms-color-surface)">
      {[
        'M9 5l12-2 2 11-13 3z',
        'M21 3l14 3-2 10-10-2z',
        'M10 17l13-3 1 13-11-1z',
        'M23 14l10 2 3 8-12 3z',
      ].map((d, i) => (
        <path key={d} d={d} opacity={isLocator ? (i === 1 ? 0.9 : 0.2) : 0.2 + 0.2 * i} />
      ))}
    </svg>
  </span>
);

/** What the chart tells, then the forms that can tell it. */
export function FormFields({
  block,
  data,
  indicators,
  zonings,
  page,
  look,
  spaceOf,
  edit,
  onAim,
}: Pick<SettingsProps, 'indicators' | 'zonings' | 'edit'> & {
  block: BlockOf<'chart'>;
  data: BlockData | null;
  page: OfPage;
  look: string;
  spaceOf: SpaceOf;
  /** Asks for a target, which a form lacks. */
  onAim: () => void;
}): ReactNode {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [isOpen, setOpen] = useState(false);
  const answers = useRef<Answers>({ byQuestion: new Map(), asked: null });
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
    () => (question ? adviceFor(question, { kind, data: binding, options }, loaded, indicator, zonings) : []),
    [question, kind, binding, options, loaded, indicator, zonings],
  );
  const own = pageFor(block, page);
  const noteOf = (form: ChartKind, problem: ChartProblem) => {
    const { why, fix } =
      indicator && loaded && binding.from === 'catalogue'
        ? reasonOf(form, problem, binding.request, chartInputOf(loaded, options), {
            ...{ indicator, indicators, zonings, entity: own.entity },
          })
        : {};
    const said = why ? say.why[why] : `${sentence(texts.blocks.problems[problem])}.`;
    return fix ? `${said} ${say.fixes[fix]}` : said;
  };
  // What is chosen in a list may move to another one: the focus follows.
  const isMoving = useRef(false);
  useEffect(() => {
    if (!isMoving.current) return;
    isMoving.current = false;
    if (document.activeElement === document.body)
      root.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  });
  // The annotations have no room there, and are what is typed the most.
  const drawn = JSON.stringify(kind === 'timeline' ? options : { ...options, annotations: [] });
  const show = ({ kind: form, problem }: Advice) => (
    <li key={form}>
      <Choice
        name={texts.blocks.kinds[form]}
        note={problem ? noteOf(form, problem) : ''}
        isRefused={problem !== null && form !== kind}
        isChosen={form === kind}
        onChoose={() => {
          isMoving.current = true;
          edit((block) => {
            if (block.type === 'chart') draw(block, form, indicator);
          });
        }}
        picture={
          problem ? undefined : questionOf(form) === 'where' ? (
            <MapPicture isLocator={form === 'locator-map'} />
          ) : (
            <Thumbnail
              {...{ id: block.id, kind: form, loaded, options: drawn, look, spaceOf }}
              isLate={data?.status === 'loading'}
            />
          )
        }
      />
      {form === 'bullet' && problem === 'needs-reference' && (
        <Button onPress={onAim}>{say.giveTarget}</Button>
      )}
    </li>
  );
  // The chosen form is there too, unless it cannot be drawn while three others can.
  const first = advice.slice(0, 3);
  const chosen = advice.find((one) => one.kind === kind);
  const isLeft = chosen?.problem && first.length === 3 && first.every(({ problem }) => !problem);
  if (chosen && !first.includes(chosen) && !isLeft) first[2] = chosen;

  const asked = QUESTIONS.filter((one) => one !== 'detail' && (one !== 'how-much' || question === one));
  const obstacles = indicator
    ? asked.flatMap((one) => {
        const obstacle = one === question ? null : obstacleTo(one, indicator, own);
        return obstacle ? [{ question: one, obstacle }] : [];
      })
    : [];
  return (
    <div ref={root} className={styles.fields}>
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
            const changed = structuredClone(block);
            changeQuestion(answers.current, changed, next, indicator, page, ready);
            edit((block) => {
              if (block.type !== 'chart') return;
              block.kind = changed.kind;
              block.data = changed.data;
              block.options.multiples = changed.options.multiples;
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
        <p>{`${texts.blocks.kinds[kind]}. ${noteOf(kind, missingCharts().includes(kind) ? 'not-loaded' : 'unavailable')}`}</p>
      )}
      {/* From what is asked only: nothing tells which group is protected. */}
      {loaded &&
        binding.from === 'catalogue' &&
        binding.request.splitBy &&
        binding.request.with.length > 0 &&
        chartRefusal(kind, chartInputOf(loaded, options)) === 'all-masked' && (
          <p className={styles.note}>{say.maskedTogether}</p>
        )}
      {isLeft && chosen?.problem && (
        <p className={styles.note}>{say.now(texts.blocks.kinds[kind], noteOf(kind, chosen.problem))}</p>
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
        {isOpen && <OtherForms {...{ block, loaded, indicator, zonings, show }} without={first} />}
      </details>
    </div>
  );
}

/** Each question with the forms that are not advised, then those that cannot be drawn. */
function OtherForms({
  block,
  loaded,
  indicator,
  zonings,
  show,
  without,
}: {
  block: BlockOf<'chart'>;
  loaded: Loaded | undefined;
  indicator: Indicator | undefined;
  zonings: SettingsProps['zonings'];
  show: (advice: Advice) => ReactNode;
  without: readonly Advice[];
}): ReactNode {
  const id = useId();
  const others = QUESTIONS.map((question) => ({
    question,
    advice: (question === 'detail' ? [] : adviceFor(question, block, loaded, indicator, zonings)).filter(
      ({ kind }) => !without.some((one) => one.kind === kind),
    ),
  }));
  const refused = others.flatMap(({ advice }) => advice.filter(({ problem }) => problem));
  return (
    <div className={styles.forms}>
      {others.flatMap(({ question, advice }) => {
        const possible = advice.filter(({ problem }) => !problem);
        if (possible.length === 0) return [];
        return [
          <div key={question}>
            <h4 id={`${id}-${question}`} className={styles.label}>
              {say.questions[question]}
            </h4>
            <ul className={styles.forms} aria-labelledby={`${id}-${question}`}>
              {possible.map(show)}
            </ul>
          </div>,
        ];
      })}
      {refused.length > 0 && (
        <details className={styles.all}>
          <summary>{say.refused}</summary>
          <ul className={styles.forms}>{refused.map(show)}</ul>
        </details>
      )}
    </div>
  );
}
