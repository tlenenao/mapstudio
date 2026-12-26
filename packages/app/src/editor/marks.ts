import { create } from 'zustand';
import { hasMark, setMark } from '../onboarding/tour.ts';

export const MARKS = ['rulers', 'grid', 'safe', 'bleed'] as const;
export type Mark = (typeof MARKS)[number];
const keyOf = (mark: Mark) => `mapstudio:marks-1:${mark}`;

/** The marks shown over the page: a choice of this device, never of the infographic. */
export const useMarks = create(
  () => Object.fromEntries(MARKS.map((mark) => [mark, hasMark(keyOf(mark))])) as Record<Mark, boolean>,
);
export function toggleMark(mark: Mark): void {
  const isOn = !useMarks.getState()[mark];
  setMark(keyOf(mark), isOn);
  useMarks.setState({ [mark]: isOn });
}
