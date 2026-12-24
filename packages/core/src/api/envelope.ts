import { LIMITS_MESSAGE, withinLimits } from '../schema/index.ts';
import { z } from '../schema/zod.ts';

// A definition and a layout, each as large as allowed, and the envelope of MAX_PATCHES patches.
const MAX_REQUEST_VALUES = 105_000;
// First of all: 500 patches, each within the limits of one value, would exhaust the memory of the service.
export const request = <T extends z.ZodType>(schema: T) =>
  z
    .unknown()
    .refine((input) => withinLimits(input, MAX_REQUEST_VALUES), { abort: true, error: LIMITS_MESSAGE })
    .pipe(schema);
