import type { ReactNode } from 'react';
import { panelTexts } from '../texts/map-panel.ts';
import { FilterFields } from './FilterFields.tsx';
import type { MapSection } from './section.ts';

export const LayersSection = (section: MapSection): ReactNode => (
  <details>
    <summary>{panelTexts.advanced.layers}</summary>
    <FilterFields key={section.chosen.key} {...section} />
  </details>
);
