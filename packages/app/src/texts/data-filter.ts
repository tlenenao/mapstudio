import type { Condition, DataFilter } from '@mapstudio/core';

/** The filter of one block, loaded with its fields. */
export const dataFilterTexts = {
  title: 'Filtre de ce bloc',
  none: 'Toutes les lignes sont comptées.',
  protected:
    'Cette source a un seuil : une page ne peut pas y filtrer un bloc, car les lignes laissées se retrouveraient par soustraction.',
  noDimension: 'Cet indicateur n’a pas de critère pour filtrer.',
  notRead: 'L’indicateur de ce bloc n’est pas encore lu.',
  matches: { all: 'Toutes les conditions', any: 'Une seule suffit' } satisfies Record<
    DataFilter['match'],
    string
  >,
  between: 'Entre les groupes, garder les lignes qui suivent',
  betweens: { all: 'Tous les groupes', any: 'Un seul groupe suffit' } satisfies Record<
    DataFilter['match'],
    string
  >,
  inside: (rank: number) => `Dans le groupe ${rank}`,
  group: (rank: number) => `Groupe ${rank}`,
  into: 'Ajouter dans',
  newGroup: 'Un nouveau groupe',
  dimension: 'Critère',
  test: 'Garder',
  tests: {
    in: 'Certaines valeurs',
    'not-in': 'Tout sauf certaines valeurs (garde les valeurs vides)',
    between: 'Entre deux bornes comprises',
    empty: 'Les valeurs vides',
    'not-empty': 'Les valeurs renseignées',
  } satisfies Record<Condition['op'], string>,
  known: 'Valeurs connues',
  other: 'Autres valeurs, séparées par des points-virgules',
  from: 'À partir de',
  to: 'Jusqu’à',
  add: 'Ajouter la condition',
  added: (what: string) => `Condition ajoutée : ${what}.`,
  removed: (what: string) => `Condition retirée : ${what}.`,
  // On its layer.
  ownCause: (name: string) =>
    `La statistique propre du bloc « ${name} » met un seuil sur cette couche : un filtre y serait refusé, et des valeurs peuvent être protégées. Pour le lever, donnez au bloc « ${name} » un indicateur du catalogue.`,
  remove: (what: string) => `Retirer la condition : ${what}`,
  removeShort: 'Retirer',
  full: 'Cinq groupes de dix conditions au plus.',
  wrongValues: 'Écrivez de 1 à 50 valeurs, de 200 caractères au plus.',
  wrongBounds: 'Écrivez les deux bornes : deux nombres, ou deux dates entières.',
  wrongOrder: 'La première borne dépasse la seconde.',
  // Label of the history.
  step: 'changer le filtre d’un bloc',
};
