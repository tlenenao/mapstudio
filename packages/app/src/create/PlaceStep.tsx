import { type AppSettings, formatRange, resolvePeriod } from '@mapstudio/core';
import type { DataClient } from '@mapstudio/data';
import { Button, Select } from '@mapstudio/ui';
import { type ReactNode, useMemo } from 'react';
import { todayIn } from '../data/useBlockData.ts';
import { OnDemand } from '../OnDemand.tsx';
import { createTexts as say } from '../texts/create.ts';
import { sentence, texts } from '../texts.ts';
import styles from './create.module.css';
import { type Flow, firstPeriod, PERIODS, type PeriodId, periodsFor, zoningsFor } from './flow.ts';

const loadPicker = () => import('../data/EntityPicker.tsx');
const { month, quarter, year } = texts.blocks.periods;
const labels: Record<PeriodId, string> = { month, quarter, year, '12-months': say.lastMonths };

export function PlaceStep({
  settings,
  flow: { entity, period: chosen },
  subject,
  entities,
  isKnown,
  onChange,
  onNext,
}: {
  settings: AppSettings;
  flow: Flow;
  subject: string;
  entities: DataClient['entities'];
  // Whether the entity was found in its list. The picker says what is wrong.
  isKnown: boolean;
  onChange: (changes: Pick<Flow, 'entity'> | Pick<Flow, 'period'>) => void;
  onNext: (period: PeriodId) => void;
}): ReactNode {
  const periods = useMemo(() => periodsFor(subject, entity, settings), [subject, entity, settings]);
  const zonings = useMemo(() => zoningsFor(subject, settings), [subject, settings]);
  const wanted = chosen ?? firstPeriod(subject, settings);
  const period = periods.includes(wanted) ? wanted : (periods[0] ?? wanted);
  const today = todayIn(settings.timeZone).toString();
  return (
    <>
      <div className={styles.place}>
        {zonings.length > 0 && (
          <section className={styles.panel}>
            <h2 tabIndex={-1}>{say.where}</h2>
            <OnDemand load={loadPicker} notLoaded={texts.entities.notLoaded}>
              {({ EntityPicker }) => (
                <EntityPicker
                  {...{ zonings, entities }}
                  value={entity}
                  onChange={(entity) => onChange({ entity })}
                />
              )}
            </OnDemand>
            {!entity && <p className={styles.note}>{say.everywhere}</p>}
          </section>
        )}
        {periods.length > 0 && (
          <section className={styles.panel}>
            <h2>{say.when}</h2>
            <Select
              label={say.period}
              value={period}
              options={periods.map((value) => ({ value, label: labels[value] }))}
              onChange={(period) => onChange({ period })}
            />
            <p className={styles.note}>{sentence(formatRange(resolvePeriod(PERIODS[period], today)))}</p>
          </section>
        )}
      </div>
      <div>
        <Button variant="primary" isDisabled={!isKnown} onPress={() => onNext(period)}>
          {say.next}
        </Button>
      </div>
    </>
  );
}
