// A module that `runThread` runs in its tests.
import { writeSync } from 'node:fs';
import { failure } from '../failure.ts';

const SECRET = 'a piece of the file';
const tasks = {
  echo: (value: unknown) => value,
  abort: () => {
    console.error(SECRET);
    process.abort();
  },
  exit: () => process.exit(3),
  full: () => {
    const all: number[][] = [];
    for (;;) all.push(Array.from({ length: 1000 }, (_, i) => i));
  },
  refuse: () => {
    console.warn(SECRET);
    throw Object.assign(failure(422, 'Map 4f: damaged'), { block: '4f' });
  },
  environment: () => ({ ...process.env }),
  flood: () => {
    for (;;) writeSync(1, Buffer.alloc(1_000_000));
  },
  forever: () => {
    for (;;);
  },
};
export const apart = ({ task, value }: { task: keyof typeof tasks; value?: unknown }) => tasks[task](value);
