import { Select } from '@mapstudio/ui';
import type { ReactNode } from 'react';
import { panelTexts } from '../texts/map-panel.ts';
import type { MapSection } from './section.ts';

const say = panelTexts.advanced;
export function LabelsSection({ layer, onChange }: MapSection): ReactNode {
  const labels = layer?.labels ?? null;
  const value = labels === null ? 'web-map' : labels === 'none' ? 'none' : 'own';
  const keys = (['web-map', 'none', 'own'] as const).filter((key) => key !== 'own' || value === 'own');
  return (
    <details>
      <summary>{say.labels}</summary>
      <Select
        label={say.labels}
        value={value}
        options={keys.map((key) => ({ value: key, label: say.labelled[key] }))}
        onChange={(key) =>
          key !== 'own' &&
          onChange(panelTexts.steps.labels, (setting) => {
            setting.labels = key === 'none' ? 'none' : null;
          })
        }
      />
    </details>
  );
}
