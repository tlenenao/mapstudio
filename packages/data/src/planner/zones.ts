// Apart from the other files of the planner: a Worker imports them, and must have no way to load anything.
import { nameOf, USUAL, type Zones } from './time-zone.ts';

const fieldsOf = (value: unknown) => (value ?? {}) as Record<string, unknown>;
/** Those that the names of a layer ask for. The whole table comes on demand: it may fail. */
export async function zonesFor(references: readonly unknown[]): Promise<Zones> {
  const isOther = (name: unknown) =>
    typeof name === 'string' && !name.includes('/') && !Object.hasOwn(USUAL, name);
  if (!references.map(nameOf).some(isOther)) return USUAL;
  return (await import('./windows-zones.json', { with: { type: 'json' } })).default;
}

/** What `parseCapabilities` needs for the time zones of this layer. */
export const zonesOf = (json: unknown): Promise<Zones> => {
  const { dateFieldsTimeReference, editFieldsInfo } = fieldsOf(json);
  return zonesFor([dateFieldsTimeReference, fieldsOf(editFieldsInfo).dateFieldsTimeReference]);
};
