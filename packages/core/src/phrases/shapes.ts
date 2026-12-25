import type { FactKind } from '../facts/index.ts';

// What a sentence with holes may be: nothing else is accepted. « [ … ] » may be left out. The model sees `text` only;
// the other forms are written in its place, by what the fact says, so that a shape is true whatever the values.
// Every shape filled with every kind of fact is in testing/shapes.txt, to be read again after a change here.
export type Shape = {
  text: string;
  // Change, trend, gap: the difference is written 0.
  stable?: string;
  // Share: "Autres" may hold a larger category; only one category is named.
  among?: string;
  alone?: string;
  // Record: the value is written 0, which is not "reached".
  zero?: string;
};

const EACH = 'plus que lors de {each} des {periods} {before}';
export const SHAPES: Readonly<Record<FactKind, readonly Shape[]>> = {
  change: [
    {
      text: '{subject} {moves} de {change} {compared}',
      stable: '{subject} {remains} {stable} {compared}',
    },
    {
      text: '{subject} {is} en {direction} de {change} {compared}',
      stable: '{subject} {is} {stable} {compared}',
    },
    {
      text: '{subject} : {direction} de {change} {compared}',
      stable: '{subject} : niveau stable {compared}',
    },
    {
      text: '{subject} : en {direction} de {change} {compared}',
      stable: '{subject} : stabilité {compared}',
    },
    {
      text: '{subject} : une {direction} de {change} {compared}',
      stable: '{subject} : un niveau stable {compared}',
    },
    {
      text: 'Pour {topic}, la {direction} est de {change} {compared}',
      stable: 'Pour {topic}, le niveau est stable {compared}',
    },
    {
      text: 'Une {direction} de {change} pour {topic} {compared}',
      stable: 'Un niveau stable pour {topic} {compared}',
    },
  ],
  trend: [
    {
      text: '{subject} {follows} une tendance à la {direction} sur {periods}, entre {from} et {to}',
      stable: '{subject} {remains} globalement {stable} sur {periods}, entre {from} et {to}',
    },
    {
      text: 'Entre {from} et {to}, {topic} {shows} une tendance à la {direction}',
      stable: 'Entre {from} et {to}, {topic} {remains} globalement {stable}',
    },
    {
      text: 'Entre {from} et {to}, la tendance est à la {direction} pour {topic}',
      stable: 'Entre {from} et {to}, la tendance est stable pour {topic}',
    },
    {
      text: '{subject} : tendance à la {direction} sur {periods}, entre {from} et {to}',
      stable: '{subject} : tendance stable sur {periods}, entre {from} et {to}',
    },
    {
      text: '{subject} : tendance à la {direction} entre {from} et {to}',
      stable: '{subject} : tendance stable entre {from} et {to}',
    },
    {
      text: 'Tendance à la {direction} pour {topic}, entre {from} et {to}',
      stable: 'Tendance stable pour {topic}, entre {from} et {to}',
    },
  ],
  gap: [
    {
      text: '{subject} {stands} {gap} {side} de la référence « {reference} »',
      stable: '{subject} {stands} au même niveau que la référence « {reference} »',
    },
    {
      text: 'Par rapport à la référence « {reference} », {topic} {stands} {gap} plus {height}',
      stable: 'Par rapport à la référence « {reference} », {topic} {stands} au même niveau',
    },
    {
      text: 'Pour {topic}, le niveau est {gap} {side} de la référence « {reference} »',
      stable: 'Pour {topic}, le niveau est le même que celui de la référence « {reference} »',
    },
    {
      text: '{subject} : {gap} {side} de la référence « {reference} »',
      stable: '{subject} : au même niveau que la référence « {reference} »',
    },
    {
      text: '{subject} : {gap} de {quantity} que la référence « {reference} »',
      stable: '{subject} : même niveau que la référence « {reference} »',
    },
    {
      text: '{subject}, par rapport à la référence « {reference} » : {gap} de {quantity}',
      stable: '{subject}, par rapport à la référence « {reference} » : même niveau',
    },
  ],
  record: [
    {
      text: `{subject} {reaches} {value} {period}[, ${EACH}]`,
      zero: `{subject} {is} à {value} {period}[, ${EACH}]`,
    },
    { text: 'Avec {value} {period}, {topic} {exceeds} {own} niveau de {each} des {periods} {before}' },
    { text: `Pour {topic}, le niveau est de {value} {period}[, ${EACH}]` },
    { text: `{subject} : {value} {period}[, ${EACH}]` },
    { text: '{subject} : {value} {period}, au-dessus du niveau de {each} des {periods} {before}' },
    {
      text: `{subject}, niveau atteint {period} : {value}[, ${EACH}]`,
      zero: `{subject}, niveau {period} : {value}[, ${EACH}]`,
    },
  ],
  // `total` may name what the total is of, after a comma: nothing follows it.
  share: [
    {
      text: 'Pour {topic}, dans la répartition par {breakdown}, « {category} » arrive en tête, avec {share} {total}',
      among:
        'Pour {topic}, dans la répartition par {breakdown}, « {category} » arrive en tête parmi les {shown}\u00a0catégories affichées, avec {share} {total}',
      alone:
        'Pour {topic}, dans la répartition par {breakdown}, « {category} », seule catégorie affichée, représente {share} {total}',
    },
    {
      text: '{subject}, répartition par {breakdown} : « {category} » arrive en tête, avec {share} {total}',
      among:
        '{subject}, répartition par {breakdown} : « {category} » arrive en tête parmi les {shown}\u00a0catégories affichées, avec {share} {total}',
      alone:
        '{subject}, répartition par {breakdown} : « {category} », seule catégorie affichée, représente {share} {total}',
    },
    { text: 'Pour {topic}, « {category} » représente {share} {total}' },
    { text: 'Pour {topic}, dans la répartition par {breakdown}, « {category} » représente {share} {total}' },
    { text: '{subject} : « {category} » représente {share} {total}' },
    { text: '{subject}, répartition par {breakdown} : « {category} » représente {share} {total}' },
  ],
  concentration: [
    {
      text: 'Pour {topic}, dans la répartition par {breakdown}, {categories}\u00a0catégories réunissent {share} {total}',
    },
    {
      text: 'Pour {topic}, dans la répartition par {breakdown}, {categories}\u00a0catégories représentent ensemble {share} {total}',
    },
    {
      text: 'Dans la répartition par {breakdown}, pour {topic}, {categories}\u00a0catégories réunissent {share} {total}',
    },
    {
      text: 'Dans la répartition par {breakdown}, pour {topic}, {categories}\u00a0catégories représentent ensemble {share} {total}',
    },
    {
      text: '{subject}, répartition par {breakdown} : {categories}\u00a0catégories réunissent {share} {total}',
    },
    {
      text: '{subject}, répartition par {breakdown} : {categories}\u00a0catégories représentent ensemble {share} {total}',
    },
  ],
  // The order is always said: the first for a delay could be read as the shortest.
  // « Place » and « position » are followed by « ex æquo » when the rank is shared.
  rank: [
    { text: 'Pour {topic}, « {entity} » occupe la {rank}\u00a0place sur {of}, par ordre décroissant' },
    { text: 'Pour {topic}, « {entity} » arrive en {rank}\u00a0position sur {of}, par ordre décroissant' },
    { text: 'Par ordre décroissant, « {entity} » occupe la {rank}\u00a0place sur {of} pour {topic}' },
    { text: '{subject} : « {entity} » occupe la {rank}\u00a0place sur {of}, par ordre décroissant' },
    { text: '{subject} : « {entity} » arrive en {rank}\u00a0position sur {of}, par ordre décroissant' },
    { text: '{subject} : {rank}\u00a0place sur {of} pour « {entity} », par ordre décroissant' },
  ],
};
