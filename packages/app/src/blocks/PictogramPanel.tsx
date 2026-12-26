import type { BlockOf } from '@mapstudio/core';
import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { IconPicker } from '../icons/IconPicker.tsx';
import { objectTexts } from '../texts/objects.ts';
import { AltFields } from './AltFields.tsx';
import type { ObjectSettings } from './ObjectPanel.tsx';

const say = objectTexts.pictogram;
type Tint = BlockOf<'pictogram'>['tint'];
const TINTS = (Object.keys(say.tints) as Tint[]).map((value) => ({ value, label: say.tints[value] }));

export function PictogramPanel(settings: ObjectSettings<'pictogram'>): ReactNode {
  const { block, edit } = settings;
  return (
    <>
      <IconPicker
        value={block.icon}
        onChange={(icon) =>
          edit((target) => {
            target.icon = icon;
          })
        }
      />
      <Select
        label={say.tint}
        value={block.tint}
        options={TINTS}
        onChange={(tint) =>
          edit((target) => {
            target.tint = tint;
          })
        }
      />
      <AltFields {...settings} />
    </>
  );
}
