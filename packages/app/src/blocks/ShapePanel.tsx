import type { BlockOf, Paint } from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { objectTexts } from '../texts/objects.ts';
import type { ObjectSettings } from './ObjectPanel.tsx';
import { paintColors } from './objects.ts';

const say = objectTexts.shape;
const optionsOf = <T extends string>(names: Record<T, string>) =>
  (Object.keys(names) as T[]).map((value) => ({ value, label: names[value] }));

const PAINTS: Record<Paint['kind'], Paint> = {
  solid: { kind: 'solid', color: null },
  pattern: { kind: 'pattern', pattern: 'lines', color: null },
  gradient: { kind: 'gradient', from: null, to: null, direction: 'down' },
};
export function ShapePanel({ block, edit, theme }: ObjectSettings<'shape'>): ReactNode {
  const { shape, paint } = block;
  const paintWith = (change: Partial<Paint>) =>
    edit((target) => {
      target.paint = { ...paint, ...change } as Paint;
    });
  // Two choices with the same colour would be the same one.
  const color = (label: string, value: string | null, change: (color: string | null) => Partial<Paint>) => (
    <Select
      label={label}
      value={value ?? ''}
      options={paintColors(theme, value)}
      onChange={(next) => paintWith(change(next || null))}
    />
  );
  return (
    <>
      <Select<BlockOf<'shape'>['shape']>
        label={say.shape}
        value={shape}
        options={optionsOf(say.shapes)}
        onChange={(next) =>
          edit((target) => {
            target.shape = next;
          })
        }
      />
      <Select<Paint['kind']>
        label={say.paint}
        value={paint.kind}
        options={optionsOf(say.paints)}
        onChange={(kind) =>
          edit((target) => {
            target.paint = PAINTS[kind];
          })
        }
      />
      {paint.kind === 'pattern' && (
        <Select
          label={say.pattern}
          value={paint.pattern}
          options={optionsOf(say.patterns)}
          onChange={(pattern) => paintWith({ pattern })}
        />
      )}
      {paint.kind === 'gradient' ? (
        <>
          {color(say.from, paint.from, (from) => ({ from }))}
          {color(say.to, paint.to, (to) => ({ to }))}
          <Select
            label={say.direction}
            value={paint.direction}
            options={optionsOf(say.directions)}
            onChange={(direction) => paintWith({ direction })}
          />
        </>
      ) : (
        color(say.color, paint.color, (next) => ({ color: next }))
      )}
    </>
  );
}
