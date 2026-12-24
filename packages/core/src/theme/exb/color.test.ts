import { expect, test } from 'vitest';
import { parseColor } from './index.ts';

test.each([
  '#0af',
  '#00AAFF',
  ' #00aaff ',
  'rgb(0 170 255)',
  'rgb(0,170,255)',
  'RGB( 0 , 170 , 255 )',
  'rgba(0,170,255,1)',
  'rgba(0, 170, 255, 1.0)',
  'rgb(0 170 255 / 100%)',
])('reads %s', (text) => {
  expect(parseColor(text)).toBe('#00aaff');
});
test.each([
  ...['', '#', '#0a', '#00aaf', '#00aaff0', '#00aagg', '00aaff', 'red', 'inherit'],
  ...[
    'rgb(0,170)',
    'rgb(0,170,256)',
    'rgb(-1,0,0)',
    'rgb(0,,170,255)',
    'rgb(0170255)',
    'rgb(0,170,255',
    'rgb()',
  ],
  ...[
    'rgba(0,170,255,0)',
    'rgba(0,170,255,0.99)',
    'rgba(0,170,255,.5)',
    'rgb(0 170 255 / 99%)',
    'transparent',
  ],
  ...[
    'red;}body{display:none',
    '#00aaff;}body{display:none',
    '#00aaff\n}',
    'url(https://files.example/a.png)',
  ],
  ...['</style>', 'var(--a)', 'expression(1)', '#00aaff</style>', '#００aaff', 'rgb(٠,170,255)'],
])('refuses %j', (text) => {
  expect(parseColor(text)).toBeNull();
});
// Without a limit of length, an expression that goes back on its steps would take hours.
test.each(['#', ' ', 'rgb(', 'rgb(0 ', 'rgb(0,0,0,', '0'])('refuses a very long text of %j', (part) => {
  expect(parseColor(part.repeat(1_000_000))).toBeNull();
  expect(parseColor(`rgb(0${part.repeat(1_000_000)})`)).toBeNull();
  expect(parseColor(`rgb(0,0,0,${part.repeat(1_000_000)}`)).toBeNull();
});
test('reads up to 64 characters', () => {
  expect(parseColor('#00aaff'.padEnd(64))).toBe('#00aaff');
  expect(parseColor('#00aaff'.padEnd(65))).toBeNull();
});
