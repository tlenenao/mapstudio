// Sentences with named holes, without their full stop. None holds a figure: every number comes from a fact.
// `sentence`: the subject has an article and agrees with the verb. `name`: it is only a label, nothing agrees.
export type Templates = Readonly<Record<'sentence' | 'name', readonly string[]>>;

// "Pour les réparations": no contraction to make, unlike "la part des réparations".
const about = (...endings: string[]): Templates => ({
  sentence: endings.map((ending) => `Pour {topic}, ${ending}`),
  name: endings.map((ending) => `{subject} : ${ending}`),
});
// The breakdown tells apart the facts of two charts about the same indicator.
const within = (...endings: string[]): Templates => ({
  sentence: endings.map((ending) => `Pour {topic}, dans la répartition par {breakdown}, ${ending}`),
  name: endings.map((ending) => `{subject}, répartition par {breakdown} : ${ending}`),
});

export const TEMPLATES = {
  change: {
    sentence: [
      '{subject} {moves} de {change} {compared}',
      '{subject} {is} en {direction} de {change} {compared}',
    ],
    name: [
      '{subject} : en {direction} de {change} {compared}',
      '{subject} : {direction} de {change} {compared}',
    ],
  },
  changeStable: {
    sentence: ['{subject} {remains} {stable} {compared}', '{subject} {is} {stable} {compared}'],
    name: ['{subject} : niveau stable {compared}'],
  },
  // Not the pace: it is a part of the mean, and would be read as a growth.
  trend: {
    sentence: [
      '{subject} {follows} une tendance à la {direction} sur {periods}, entre {from} et {to}',
      'Entre {from} et {to}, {topic} {shows} une tendance à la {direction}',
    ],
    name: [
      '{subject} : tendance à la {direction} sur {periods}, entre {from} et {to}',
      '{subject} : tendance à la {direction} entre {from} et {to}',
    ],
  },
  trendStable: {
    sentence: [
      '{subject} {remains} globalement {stable} sur {periods}, entre {from} et {to}',
      'Entre {from} et {to}, {topic} {remains} globalement {stable}',
    ],
    name: [
      '{subject} : tendance stable sur {periods}, entre {from} et {to}',
      '{subject} : tendance stable entre {from} et {to}',
    ],
  },
  gap: {
    sentence: [
      '{subject} {stands} {gap} {side} de la référence « {reference} »',
      'Par rapport à la référence « {reference} », {topic} {stands} {gap} plus {height}',
    ],
    name: [
      '{subject} : {gap} {side} de la référence « {reference} »',
      '{subject} : {gap} de {quantity} que la référence « {reference} »',
    ],
  },
  gapStable: {
    sentence: [
      '{subject} {stands} au même niveau que la référence « {reference} »',
      'Par rapport à la référence « {reference} », {topic} {stands} au même niveau',
    ],
    name: [
      '{subject} : au même niveau que la référence « {reference} »',
      '{subject} : même niveau que la référence « {reference} »',
    ],
  },
  record: {
    sentence: [
      '{subject} {reaches} {value} {period}, plus que lors de {each} des {periods} {before}',
      'Avec {value} {period}, {topic} {exceeds} {own} niveau de {each} des {periods} {before}',
    ],
    name: [
      '{subject} : {value} {period}, au-dessus du niveau de {each} des {periods} {before}',
      '{subject} : {value} {period}, plus que lors de {each} des {periods} {before}',
    ],
  },
  share: within(
    'la plus grande catégorie est « {category} », avec {share} du total',
    '« {category} » est la plus grande catégorie, avec {share} du total',
  ),
  shareAmong: within(
    'parmi les {shown}\u00a0catégories affichées, la plus grande est « {category} », avec {share} du total',
    '« {category} » est la plus grande des {shown}\u00a0catégories affichées, avec {share} du total',
  ),
  shareAlone: within(
    'la seule catégorie affichée, « {category} », représente {share} du total',
    '« {category} », seule catégorie affichée, représente {share} du total',
  ),
  concentration: within(
    '{categories}\u00a0catégories réunissent {share} du total',
    '{categories}\u00a0catégories représentent ensemble {share} du total',
  ),
  // Without the order, the first for a delay could be read as the shortest.
  rank: about(
    '« {entity} » occupe la {rank}\u00a0place sur {of}, par ordre décroissant',
    '« {entity} » arrive en {rank}\u00a0position sur {of}, par ordre décroissant',
  ),
  rankTied: about(
    '« {entity} » se classe {rank}\u00a0ex æquo sur {of}, par ordre décroissant',
    '« {entity} » est {rank}\u00a0ex æquo sur {of}, par ordre décroissant',
  ),
  // "Premier" would have to agree with the entity.
  rankTiedFirst: about(
    '« {entity} » occupe la {rank}\u00a0place ex æquo sur {of}, par ordre décroissant',
    '« {entity} » arrive en {rank}\u00a0position ex æquo sur {of}, par ordre décroissant',
  ),
} satisfies Record<string, Templates>;

export const ALL_TEMPLATES: readonly string[] = Object.values(TEMPLATES).flatMap(({ sentence, name }) => [
  ...sentence,
  ...name,
]);
