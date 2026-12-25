import type { LayerFacts } from '@mapstudio/core';
import type { MapErrorCode } from '@mapstudio/map';

type LayerProblem = NonNullable<LayerFacts['problem']>;
const layerProblems: Record<LayerProblem, string> = {
  forbidden:
    'vous n’y avez pas accès, ou son serveur n’est pas autorisé dans MapStudio. Demandez l’accès à la personne qui gère la couche ou MapStudio.',
  redirected:
    'son serveur renvoie vers une autre adresse, que MapStudio ne suit pas. Demandez à la personne qui gère la carte d’y mettre l’adresse finale du service.',
  missing:
    'elle, ou un champ de son dessin, n’existe plus, ou ce dessin est illisible. Choisissez une autre couche ou un autre style.',
  unreachable: 'son serveur n’a pas répondu, ou pas ce qui était demandé. Rouvrez la carte dans un instant.',
  unsupported:
    'MapStudio ne sait pas lire ce type de couche, un fichier KML par exemple. Publiez ses données en couche d’entités, puis remplacez-la dans la carte.',
};
/** The maps: loaded on demand, with them. */
export const mapTexts = {
  /** Why a map is not shown. */
  problems: {
    'session-lost': 'Votre session est terminée. Reconnectez-vous pour revoir la carte.',
    forbidden:
      'Vous n’avez pas accès à cette carte. Demandez-le à la personne qui la gère, ou choisissez une autre carte.',
    redirected:
      'Le serveur de cette carte renvoie vers une autre adresse, que MapStudio ne suit pas. Demandez à la personne qui gère MapStudio de mettre l’adresse finale dans ses réglages.',
    'not-found': 'Cette carte n’existe plus dans le Portal. Choisissez une autre carte.',
    unreachable: 'La carte ne répond pas. Réessayez dans un instant.',
    unsupported:
      'MapStudio ne peut pas donner une échelle à cette carte, ou ne connaît pas sa version. Choisissez une carte en deux dimensions, dans une projection locale en mètres ou en Web Mercator.',
    'sdk-missing':
      'Un fichier nécessaire aux cartes manque dans MapStudio. Rechargez la page ; si cela continue, prévenez la personne qui gère MapStudio.',
    'print-failed': 'La carte n’a pas pu être imprimée. Réessayez dans un instant.',
    'print-size':
      'La carte imprimée n’a pas la taille demandée. Réessayez, puis prévenez la personne qui gère MapStudio.',
  } satisfies Record<MapErrorCode, string>,
  /** Which layer is missing, or not whole, and why. */
  layer: (title: string, problem: LayerProblem) =>
    `La couche « ${title || 'sans nom'} » manque ou est incomplète : ${layerProblems[problem]}`,
};
