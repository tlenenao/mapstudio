import {
  canReuse,
  convert,
  DEFAULT_THEME,
  type FrozenParagraph,
  frozenLayoutOf,
  inputOf,
  type Paragraph,
  prepareCharts,
  renderChart,
  renderKpi,
  styleOf,
  svgToString,
  textKey,
  typeset,
} from '@mapstudio/core';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { contextOf, resultOf } from '../../../core/src/charts/testing/index.ts';
import '../../../ui/src/tokens.css';
import '../../src/fonts.css';
import { FrozenText } from '../../src/page/FrozenText.tsx';
import { createMeasurer, heightOf, type TextInput } from '../../src/text/freeze.ts';

const long =
  "La fréquentation des ateliers de réparation augmente régulièrement : l'accompagnement des participantes et des participants, l'approvisionnement en pièces détachées et l'organisation des permanences expliquent cette progression exceptionnelle.";
const one = (runs: Paragraph['runs'], change: Partial<Paragraph> = {}): Paragraph => ({
  kind: 'body',
  align: 'left',
  runs,
  ...change,
});
const input = (text: Paragraph[], change: Partial<TextInput> = {}): TextInput => ({
  text,
  role: 'body',
  width: 60,
  theme: DEFAULT_THEME,
  body: 10,
  ...change,
});

// Ten imaginary texts, from 7 to 36 points.
const samples: Record<string, TextInput> = {
  justified: input([one([{ text: long }], { align: 'justify' })]),
  left: input([one([{ text: long }])], { body: 9 }),
  centred: input([one([{ text: long }], { align: 'center' })]),
  right: input([one([{ text: long }], { align: 'right' })]),
  marks: input([
    one(
      [
        { text: 'Des réparations ' },
        { text: 'nettement plus nombreuses', bold: true },
        { text: ' que prévu, ' },
        { text: 'surtout au printemps', italic: true },
        { text: ', et ' },
        { text: 'particulièrement appréciées', bold: true, italic: true },
        { text: ' par les bénéficiaires.' },
      ],
      { align: 'justify' },
    ),
  ]),
  positions: input([
    one(
      [
        { text: 'Le 1' },
        { text: 'er', position: 'super' },
        { text: ' trimestre, la surface atteint 1 250 m' },
        { text: '2', position: 'super' },
        { text: ' et les émissions de CO' },
        { text: '2', position: 'sub' },
        { text: ' diminuent de 12 % dans le 3' },
        { text: 'e', position: 'super' },
        { text: ' atelier.' },
      ],
      { align: 'justify' },
    ),
  ]),
  list: input([
    one([{ text: 'À retenir' }], { kind: 'heading' }),
    one([{ text: 'Les réparations simples représentent la majorité des demandes.' }], { kind: 'bullet' }),
    one([{ text: 'Les pièces ' }, { text: 'réutilisées', bold: true }, { text: ' progressent.' }], {
      kind: 'bullet',
    }),
    one([{ text: 'Et après ?' }]),
  ]),
  wide: input(
    [one([{ text: 'Voir https://exemple.example/ateliers/reparations/2024 et anticonstitutionnellement.' }])],
    {
      width: 22,
    },
  ),
  small: input([one([{ text: `Sources : ${long}` }])], { role: 'sources', body: 7 }),
  large: input([one([{ text: 'Réparer plutôt que remplacer' }], { kind: 'heading' })], {
    role: 'title',
    body: 36 / 2.6,
    width: 90,
  }),
};

const rootElement = document.getElementById('root');
const host = document.getElementById('host');
if (!rootElement || !host) throw new Error('No element');
const root = createRoot(rootElement);

// Draws paragraphs, each block in a frame of its width, and waits for them to be there.
function show(
  blocks: { name: string; width: number; paragraphs: readonly FrozenParagraph[] }[],
  printing = false,
) {
  flushSync(() =>
    root.render(
      <main>
        {blocks.map(({ name, width, paragraphs }) => (
          <div
            key={name}
            data-name={name}
            style={{
              width: `${width}mm`,
              height: `${heightOf(paragraphs)}mm`,
              margin: '6mm',
              background: 'linear-gradient(#ffffff, #ffffff)',
              outline: '1px solid #c3cad1',
            }}
          >
            <FrozenText paragraphs={paragraphs} printing={printing} />
          </div>
        ))}
      </main>,
    ),
  );
}

const kit = {
  canReuse,
  contextOf,
  convert,
  createMeasurer,
  DEFAULT_THEME,
  frozenLayoutOf,
  heightOf,
  host,
  input,
  long,
  one,
  inputOf,
  prepareCharts,
  renderChart,
  renderKpi,
  resultOf,
  samples,
  show,
  styleOf,
  svgToString,
  textKey,
  typeset,
};
export type Kit = typeof kit;
Object.assign(window, { kit });
