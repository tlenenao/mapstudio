import { StyleRefusal } from '@mapstudio/core';

/** The style of a layer. */
export const mapStyleTexts = {
  computing: 'Calcul…',
  failed:
    'Les valeurs de cette couche n’ont pas pu être lues. Le style n’a pas changé. Réessayez dans un instant.',
  codes: {
    'session-lost': 'Votre session est terminée. Reconnectez-vous pour changer ce style.',
    forbidden:
      'Vous n’avez pas accès aux valeurs de cette couche, ou une règle de MapStudio la protège. Choisissez une autre couche.',
    unsupported:
      'Les valeurs de ce champ ne permettent pas ce style. Choisissez un autre champ ou un autre style.',
  } as Record<string, string>,
  refusals: {
    geometry: 'Ce style ne convient pas à la forme de cette couche. Choisissez un autre style.',
    field: 'Ce style a besoin d’un champ de nombres. Choisissez un autre champ.',
    negative:
      'Ce champ a des valeurs négatives, que la taille d’un symbole ne peut pas montrer. Choisissez des classes de couleurs.',
    statistics:
      'Les valeurs de ce champ ne permettent pas ce style. Choisissez un autre champ ou un autre style.',
  } satisfies Record<StyleRefusal['reason'], string>,
};
/** What `restyle` threw, as a person reads it. The style is still the one before. */
export function whyNotStyled(error: unknown): string {
  if (error instanceof StyleRefusal) return mapStyleTexts.refusals[error.reason];
  const { code = '' } = (error ?? {}) as { code?: string };
  return Object.hasOwn(mapStyleTexts.codes, code)
    ? (mapStyleTexts.codes[code] as string)
    : mapStyleTexts.failed;
}
