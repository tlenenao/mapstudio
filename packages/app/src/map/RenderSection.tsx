import type { ReactNode } from 'react';
import { panelTexts } from '../texts/map-panel.ts';
import type { MapSection } from './section.ts';

const say = panelTexts.advanced;
/** Says it only: the symbols one by one, and the JSON, come later. */
export const RenderSection = ({ layer }: MapSection): ReactNode => (
  <details>
    <summary>{say.render}</summary>
    <p>{say.renders[!layer?.style ? 'original' : layer.style.spec ? 'spec' : 'expert']}</p>
  </details>
);
