import { expect, test } from 'vitest';
import { panelTexts } from '../texts/map-panel.ts';
import { testOf } from './FilterFields.tsx';

const say = panelTexts.filter;
const typed = { values: '', from: '', to: '' };

test('what is typed makes a filter, or says why it does not', () => {
  expect(testOf('one-of', 'text', { ...typed, values: ' small ; large;small; ' })).toEqual({
    is: 'one-of',
    values: ['small', 'large'],
  });
  expect(testOf('one-of', 'number', { ...typed, values: '1,5; 2' })).toEqual({
    is: 'one-of',
    values: [1.5, 2],
  });
  expect(testOf('one-of', 'number', { ...typed, values: '1; two' })).toBe(say.wrongNumber);
  expect(testOf('one-of', 'text', { ...typed, values: ' ; ' })).toBe(say.wrongValues);
  expect(testOf('one-of', 'number', { ...typed, values: '2; 3' }, [2, 4])).toEqual({
    is: 'one-of',
    values: [2, 4, 3],
  });
  expect(testOf('one-of', 'text', typed, ['small'])).toEqual({ is: 'one-of', values: ['small'] });
  const many = Array.from({ length: 51 }, (_, i) => i);
  expect(testOf('one-of', 'number', typed, many)).toBe(say.wrongValues);
  expect(testOf('between', 'number', { ...typed, from: '3' })).toEqual({ is: 'between', from: 3, to: null });
  expect(testOf('between', 'number', { ...typed, from: '0', to: '0' })).toEqual({
    is: 'between',
    from: 0,
    to: 0,
  });
  expect(testOf('between', 'number', typed)).toBe(say.wrongNumber);
  expect(testOf('between', 'number', { ...typed, from: '4', to: '3' })).toBe(say.wrongOrder);
  expect(testOf('period', 'date', typed)).toEqual({ is: 'period', period: null });
});
