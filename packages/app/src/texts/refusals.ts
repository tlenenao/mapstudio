import { texts } from '../texts.ts';

/** Why a request is refused, and what to do. Out of `texts.ts`: the screens without figures do not load them. */
const GUARDED = 'Ces données protègent les petits effectifs :';
export const refusalTexts = {
  // Before the refusal of another block of its layer: what it says to do would lose the block.
  ownCause: (name: string) =>
    `C’est à cause de la statistique propre du bloc « ${name} » : donnez-lui un indicateur du catalogue pour revoir ce bloc.`,
  allPages: 'Toutes les pages du document comptent ensemble, comme une seule.',
  refusals: {
    'unknown-field': 'Un champ de cet indicateur n’existe pas dans la couche.',
    'unknown-dimension': 'Ce regroupement n’existe pas pour cet indicateur.',
    'unknown-zoning': 'Cet indicateur ne peut pas être limité à cette entité.',
    'unknown-entity': texts.data.unknownEntity,
    'no-date-field': 'Cet indicateur n’a pas de date : ni évolution, ni comparaison.',
    'period-not-started': 'Cette période n’a pas encore commencé.',
    'unknown-time-zone': 'Le fuseau horaire de la couche n’est pas reconnu.',
    'no-pagination': 'La couche ne peut pas donner toutes ses données.',
    'too-many-queries': 'Cette demande est trop détaillée. Choisissez une période plus courte.',
    'too-many-rows': 'Cette demande porte sur trop de données. Choisissez une période plus courte.',
    'too-many-entities':
      'La liste des territoires est trop longue pour être lue. Choisissez un autre découpage.',
    'too-detailed':
      'Ce découpage est trop détaillé pour une carte schématique. Choisissez un regroupement en zones moins nombreuses.',
    'entities-denied': 'Vous n’avez pas accès à la liste des territoires.',
    'others-not-computable': 'Le groupe « Autres » ne peut pas être calculé. Augmentez la limite.',
    'split-not-computable': 'Ce croisement ne peut pas être calculé. Choisissez une autre répartition.',
    'spread-not-computable': 'La dispersion ne peut pas être calculée ici. Retirez-la de la demande.',
    'not-normalisable':
      'Cette valeur ne peut pas être rapportée à ce dénominateur. Choisissez une entité, ou un regroupement par entité.',
    'filter-not-computable':
      'Le filtre emploie un critère qu’un des indicateurs de ce bloc n’a pas, ou n’a plus. Changez le filtre, ou retirez cet indicateur.',
    'filter-wrong-value': 'le filtre a une valeur que ce critère ne peut pas avoir. Changez le filtre.',
    'filter-too-long': 'Le filtre a trop de valeurs. Retirez-en.',
    // Of a source with a threshold: what to take away.
    'protected-period': `${GUARDED} une seule période pour toute la page. Donnez à ce bloc la période de la page.`,
    'protected-entity': `${GUARDED} un seul territoire pour toute la page. Donnez à ce bloc celui de la page.`,
    'protected-split': `${GUARDED} pas de second regroupement. Retirez celui de ce bloc.`,
    'protected-reference': `${GUARDED} pas de référence. Retirez celle de ce bloc.`,
    'protected-grouping': `${GUARDED} un seul regroupement pour toute la page. Prenez ici celui du premier bloc, ou retirez l’un des deux.`,
    'protected-list': `${GUARDED} seulement les regroupements dont la liste est connue d’avance. Choisissez-en un autre, ou demandez cette liste à la personne qui gère MapStudio.`,
    'protected-measure': `${GUARDED} ni valeurs différentes, ni minimum, ni maximum, ni écart type (échantillon). Retirez cet indicateur de la page.`,
    'protected-conditions': `${GUARDED} trop d’indicateurs différents sur la page. Retirez celui-ci, ou un autre.`,
    'protected-compare': `${GUARDED} une seule comparaison pour toute la page, entre deux périodes de même forme. Retirez celle de ce bloc.`,
    'protected-fields': `${GUARDED} une seule date et un seul découpage. Cet indicateur en a d’autres : retirez-le de la page.`,
    'protected-mixed': `${GUARDED} pas de groupes d’une autre source dans le même bloc. Retirez l’un des indicateurs de ce bloc.`,
    'protected-request': `${GUARDED} cette demande n’est pas prévue. Retirez ce bloc.`,
  },
};
