// Writes the files of this folder: node packages/app/tests/files/make.ts
// All the data is invented. No spreadsheet program wrote them: the two workbooks hold the same values in the
// two ways that such programs are known to use.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { workbook, zip } from './zip.ts';

const write = (name: string, bytes: Buffer) => writeFileSync(join(import.meta.dirname, name), bytes);

const table = 'Atelier;Réparations;Part\nÉté;1 234,5;12 %\n"Vélo; roue";12;8,5 %\n';
write('utf-8.csv', Buffer.from(table));
write('utf-8-bom.csv', Buffer.from(`\uFEFF${table}`));
write('utf-16.csv', Buffer.from(`\uFEFF${table}`, 'utf16le'));
write('windows-1252.csv', Buffer.from(table, 'latin1'));

// Shared strings, relative targets, a built-in date format, a formula with its value.
write(
  'shared-strings.xlsx',
  zip(
    workbook({
      sheets: {
        Ateliers:
          '<row r="1" spans="1:4"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>' +
          '<row r="2" spans="1:4"><c r="A2" t="s"><v>4</v></c><c r="B2"><v>1234.5</v></c><c r="C2" s="1"><v>45292</v></c><c r="D2" t="b"><v>1</v></c></row>' +
          '<row r="3" spans="1:4"><c r="A3" t="s"><v>5</v></c><c r="B3"><f>B2*2</f><v>2469</v></c><c r="D3" t="e"><v>#N/A</v></c></row>',
      },
      strings:
        '<si><t>Atelier</t></si><si><t>Réparations</t></si><si><t>Ouverture</t></si><si><t>Ouvert</t></si><si><t>Été</t></si>' +
        '<si><r><rPr><b/></rPr><t xml:space="preserve">Vélo </t></r><r><t>&amp; roue</t></r></si>',
      styles: '<cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14" applyNumberFormat="1"/></cellXfs>',
    }),
  ),
);
// Inline strings, prefixed names, absolute targets, no reference on the cells of a full row, a written format.
write(
  'inline-strings.xlsx',
  zip(
    workbook({
      prefix: 'x:',
      absolute: true,
      sheets: {
        Ateliers:
          '<x:row><x:c t="inlineStr"><x:is><x:t>Atelier</x:t></x:is></x:c><x:c t="inlineStr"><x:is><x:t>Réparations</x:t></x:is></x:c><x:c t="inlineStr"><x:is><x:t>Ouverture</x:t></x:is></x:c><x:c t="inlineStr"><x:is><x:t>Ouvert</x:t></x:is></x:c></x:row>' +
          '<x:row><x:c t="inlineStr"><x:is><x:t>Été</x:t></x:is></x:c><x:c t="n"><x:v>1234.5</x:v></x:c><x:c s="2" t="n"><x:v>45292</x:v></x:c><x:c t="b"><x:v>1</x:v></x:c></x:row>' +
          '<x:row r="3"><x:c r="A3" t="str"><x:f>"Vélo "&amp;"&amp; roue"</x:f><x:v>Vélo &amp; roue</x:v></x:c><x:c r="B3"><x:v>2.469E3</x:v></x:c><x:c r="C3" s="2"/><x:c r="D3" t="e"><x:v>#N/A</x:v></x:c></x:row>',
      },
      styles:
        '<x:numFmts count="1"><x:numFmt numFmtId="164" formatCode="dd\\/mm\\/yyyy"/></x:numFmts>' +
        '<x:cellStyleXfs count="1"><x:xf numFmtId="0"/></x:cellStyleXfs>' +
        '<x:cellXfs count="3"><x:xf numFmtId="0"/><x:xf numFmtId="0"/><x:xf numFmtId="164"><x:alignment/></x:xf></x:cellXfs>',
    }),
  ),
);
