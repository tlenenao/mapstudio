import { type Block, neutralRequest } from '@mapstudio/core';
import { describe, expect, it } from 'vitest';
import { ownData } from '../../../core/src/schema/testing/own.ts';
import { nameOf, placeOf } from './announce.ts';
import { definitionOf, freeBlock, textBlock } from './testing.ts';

const data = {
  from: 'catalogue',
  request: { ...neutralRequest(), indicator: 'repairs@1', groupBy: { kind: 'none' }, compare: 'none' },
} as const;
const { id, mode, alt, group, placement } = textBlock('k', 'main', 1);
const kpi = (label: string | null): Block => ({
  id,
  mode,
  alt,
  group,
  placement,
  type: 'kpi',
  kind: 'figure',
  target: null,
  data,
  label,
});

describe('nameOf', () => {
  it('takes the label, the title or the first words, or else the type', () => {
    expect(nameOf(kpi('Réparations'))).toBe('Réparations');
    expect(nameOf(kpi(null))).toBe('chiffre clé');
    // One among several: its statistic is written on the page.
    expect(nameOf({ ...kpi(null), data: ownData('k') } as Block)).toBe('Prix');
    expect(nameOf(textBlock('t', 'main', 0, 'Bilan annuel'))).toBe('Bilan annuel');
    expect(nameOf(textBlock('t', 'main', 0, '   '))).toBe('texte');
    expect(nameOf(freeBlock('f', 0, 0))).toBe('forme');
  });
  it('cuts a long text at a word', () => {
    expect(nameOf(textBlock('t', 'main', 0, 'mot '.repeat(50)))).toBe(`${'mot '.repeat(9)}mot…`);
    expect(nameOf(textBlock('t', 'main', 0, '😀'.repeat(50))).isWellFormed()).toBe(true);
  });
});

describe('placeOf', () => {
  const page = definitionOf(textBlock('a', 'main', 0), kpi('Réparations'), textBlock('c', 'main', 7), {
    ...freeBlock('f', 12.345, 6),
  });
  it('says the slot and the rank', () => {
    expect(placeOf(page, 'k')).toBe('Bloc Réparations, emplacement principal, 2 sur 3');
  });
  it('says the position of a free block, in French numbers', () => {
    expect(placeOf(page, 'f')).toBe('Bloc forme, à 12,3 mm du bord gauche et 6 mm du haut');
  });
  it('says nothing of an unknown block', () => {
    expect(placeOf(page, 'constructor')).toBe('');
  });
});
