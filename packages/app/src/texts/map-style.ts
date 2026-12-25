import { StyleRefusal } from '@mapstudio/core';
import { type MapProblem, mapTexts } from './map.ts';

/** The style of a layer. */
export const mapStyleTexts = {
  computing: 'Calcul…',
  /** Why the values of a layer were not read. */
  problems: {
    ...mapTexts.problems,
    'session-lost': 'Votre session est terminée. Reconnectez-vous pour changer ce style.',
    forbidden:
      'Vous n’avez pas accès aux valeurs de cette couche, ou une règle de MapStudio la protège. Choisissez une autre couche.',
    redirected:
      'Le serveur de cette couche renvoie vers une autre adresse, que MapStudio ne suit pas. Demandez à la personne qui gère la carte d’y mettre l’adresse finale du service.',
    'not-found':
      'Cette couche n’est plus dans la carte, ou son service n’existe plus. Choisissez une autre couche.',
    unreachable:
      'Le serveur de cette couche n’a pas répondu, ou pas ce qui était demandé. Le style n’a pas changé. Réessayez dans un instant.',
    'too-slow':
      'Un serveur de cette carte est lent, ou il y a beaucoup de données à lire. Le style n’a pas changé. Réessayez dans un instant.',
    'too-heavy':
      'Cette carte ou ce calcul a pris trop de temps. Le style n’a pas changé. Réessayez, ou choisissez un autre style.',
    unsupported:
      'MapStudio ne peut pas calculer ce style pour ce champ ou cette couche. Choisissez un autre style, un autre champ ou une autre couche.',
  } satisfies Record<MapProblem, string>,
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
  const { problems } = mapStyleTexts;
  const { code = '' } = (error ?? {}) as { code?: string };
  return Object.hasOwn(problems, code) ? problems[code as MapProblem] : problems.unreachable;
}
