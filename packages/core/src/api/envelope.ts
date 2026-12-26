import {
  type Definition,
  DefinitionError,
  LIMITS_MESSAGE,
  parseDefinition,
  withinLimits,
} from '../schema/index.ts';
import { z } from '../schema/zod.ts';

// A definition and a layout, each as large as allowed, and the envelope of MAX_PATCHES patches.
const MAX_REQUEST_VALUES = 122_000;
// First of all: 500 patches, each within the limits of one value, would exhaust the memory of the service.
export const request = <T extends z.ZodType>(schema: T) =>
  z
    .unknown()
    .refine((input) => withinLimits(input, MAX_REQUEST_VALUES), { abort: true, error: LIMITS_MESSAGE })
    .pipe(schema);

// One spelling: they are compared as text.
export const uuidSchema = z.uuid().toLowerCase();
// The largest integer of a PostgreSQL column.
export const revisionSchema = z.int().min(1).max(2_147_483_647);

const isTimeZone = (timeZone: string) => {
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    return false;
  }
};
// An unknown one throws at each use.
export const timeZoneSchema = z.string().refine(isTimeZone);

// Not `definitionSchema`: an older definition is migrated, and a more recent one is named.
export const storedDefinitionSchema = z.unknown().transform((input, context): Definition => {
  try {
    return parseDefinition(input);
  } catch (error) {
    if (!(error instanceof DefinitionError)) throw error;
    context.addIssue({ code: 'custom', message: error.code });
    return z.NEVER;
  }
});
