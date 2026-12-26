import type { ReactNode } from 'react';
import { panelTexts } from '../texts/map-panel.ts';
import type { MapSection } from './section.ts';

const say = panelTexts.advanced;
/** Says it only: the choice comes with the galleries. */
export const BasemapSection = ({ block }: MapSection): ReactNode => (
  <details>
    <summary>{say.basemap}</summary>
    <p>{say.basemaps[block.basemap.source.from]}</p>
  </details>
);
