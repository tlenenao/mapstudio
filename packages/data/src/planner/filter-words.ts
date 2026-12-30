import type { Condition, DataFilter, Indicator } from '@mapstudio/core/schema';
import type { LayerCapabilities } from './capabilities.ts';

// Apart from its SQL: the panel of a filter only needs the words.

const MOST_NAMED = 3;
/** A filter as a reader understands it: « Appareil : vélo, grille-pain ». */
export function wordsOf(
  filter: DataFilter,
  { dimensions }: Pick<Indicator, 'dimensions'>,
  domains?: LayerCapabilities['domains'],
): string {
  const numbers = new Intl.NumberFormat('fr', { maximumFractionDigits: 20 });
  const said = (condition: Condition): string => {
    const dimension = dimensions.find(({ id }) => id === condition.dimension);
    if (!dimension) return condition.dimension;
    const { name, field, values = [] } = dimension;
    // ponytail: a code whose name is only in another field of the layer is written as it is.
    const named = (value: string | number) =>
      values.find(({ code }) => code === String(value))?.label ??
      domains?.get(field)?.get(String(value)) ??
      (typeof value === 'number' ? numbers.format(value) : value);
    const bound = (value: string | number) =>
      typeof value === 'number' ? numbers.format(value) : value.split('-').reverse().join('/');
    switch (condition.op) {
      case 'in':
      case 'not-in': {
        const more = condition.values.length - MOST_NAMED;
        const shown = condition.values.slice(0, more > 1 ? MOST_NAMED : undefined).map(named);
        const list = [...shown, ...(more > 1 ? [`et ${more} autres`] : [])].join(', ');
        return condition.op === 'in' ? `${name} : ${list}` : `${name} : tout sauf ${list}`;
      }
      case 'between':
        return `${name} : de ${bound(condition.from)} à ${bound(condition.to)}`;
      case 'empty':
        return `${name} : non renseigné`;
      case 'not-empty':
        return `${name} : renseigné`;
    }
  };
  const joined = (match: DataFilter['match'], parts: string[], isInner: boolean) => {
    const text = parts.join(match === 'all' ? ' et ' : ' ou ');
    return isInner && parts.length > 1 ? `[${text}]` : text;
  };
  const isAlone = filter.groups.length === 1;
  return joined(
    filter.match,
    filter.groups.map(({ match, conditions }) => joined(match, conditions.map(said), !isAlone)),
    false,
  );
}
