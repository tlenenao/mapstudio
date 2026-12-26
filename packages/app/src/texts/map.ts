import type { LayerFacts } from '@mapstudio/core';
import type { MapErrorCode } from '@mapstudio/map';

/** Those of the SDK, then those of the place where it runs. */
export type MapProblem = MapErrorCode | 'absent' | 'no-webgl';
type LayerProblem = NonNullable<LayerFacts['problem']>;
const layerProblems: Record<LayerProblem, string> = {
  forbidden:
    'vous n’avez pas accès à cette source, ou son serveur n’est pas autorisé dans MapStudio. Demandez l’accès à la personne qui gère la couche ou MapStudio.',
  'sign-in-needed':
    'son serveur demande une connexion, alors que MapStudio le lit comme un serveur public. Demandez à la personne qui gère la couche de l’ouvrir à tous, ou choisissez-en une autre.',
  redirected:
    'son serveur renvoie vers une autre adresse, que MapStudio ne suit pas. Demandez à la personne qui gère la carte d’y mettre l’adresse finale du service.',
  missing:
    'elle, ou un champ de son dessin, n’existe plus, ou ce dessin est illisible. Choisissez une autre couche ou un autre style.',
  unreachable: 'son serveur n’a pas répondu, ou pas ce qui était demandé. Réessayez dans un instant.',
  unsupported:
    'MapStudio ne sait pas lire ce type de couche, un fichier KML par exemple. Publiez ses données en couche d’entités, puis remplacez-la dans la carte.',
};
/** The maps: loaded on demand, with them. */
export const mapTexts = {
  loading: 'La carte arrive…',
  stillLoading: 'La carte charge encore. Vous pouvez continuer à travailler.',
  background: 'Le fond de carte manque ou est incomplet. Réessayez dans un instant.',
  /** Beside the page, for the selected map. */
  settings: {
    move: 'Déplacer la carte',
    done: 'Finir le déplacement',
    keys: 'Faites glisser la carte, ou utilisez les flèches. Les touches + et − changent l’échelle. Échap pour finir.',
    pick: 'Choisir une autre carte',
    // Labels of the history.
    moved: 'déplacer la carte',
    picked: 'choisir une autre carte',
    scale: (scale: string) => `Carte déplacée, échelle 1 : ${scale}`,
  },
  /** What is around a map on the page. */
  page: {
    credits: (names: string) => `Cartes : ${names.replace(/\.$/, '')}.`,
    refused: (title: string) => `Vous n’avez pas accès à cette source : ${title || 'sans nom'}.`,
    period: (names: string) => `Période : ${names}.`,
    badFilter: (title: string) =>
      `La couche « ${title || 'sans nom'} » n’est pas affichée : un champ de son filtre n’existe plus, ou n’est pas du bon type. Changez ce filtre.`,
    notFiltered: (title: string) =>
      `La couche « ${title || 'sans nom'} » est affichée en entier : MapStudio ne sait pas filtrer ce type de couche. Retirez son filtre, ou masquez la couche.`,
    noInset:
      'Le cadre d’une carte en encart manque : les deux cartes n’ont pas la même projection. Déplacez-les toutes les deux ; si cela ne suffit pas, choisissez deux cartes de même projection.',
    noRoom:
      'Le cadre est trop petit : une partie de la légende, l’échelle, le nord ou la carte de localisation manque. Agrandissez le bloc.',
    linkCuts:
      'Le territoire dépasse du cadre de cette carte liée. Agrandissez le bloc, reprenez la rotation de l’autre carte, ou retirez le lien.',
    placeFailed: 'La carte n’a pas pu être cadrée sur le territoire de la page : il n’a pas été lu.',
    noLocator: 'La carte de localisation manque : les contours des territoires n’ont pas été lus.',
    noPlace:
      'Le territoire de la page n’a pas de contour : la carte garde son propre cadrage. Déplacez-la si besoin.',
  },
  picker: {
    kinds: {
      'web-map': {
        search: 'Chercher une carte du Portal',
        mine: 'Seulement mes cartes',
        count: (count: number) =>
          count === 0
            ? 'Aucune carte trouvée. Essayez un autre mot.'
            : count === 30
              ? 'Voici les 30 premières cartes. Écrivez un mot pour trouver la vôtre.'
              : `${count} carte${count > 1 ? 's' : ''}`,
        untitled: 'Carte sans titre',
      },
      'feature-layer': {
        search: 'Chercher des couches du Portal',
        mine: 'Seulement mes couches',
        count: (count: number) =>
          count === 0
            ? 'Aucun service de couches trouvé. Essayez un autre mot, ou collez une adresse.'
            : count === 30
              ? 'Voici les 30 premiers services de couches. Écrivez un mot pour trouver le vôtre.'
              : `${count} service${count > 1 ? 's' : ''} de couches`,
        untitled: 'Service sans titre',
      },
    },
    searching: 'Recherche en cours…',
    failed: 'Le Portal ne répond pas. Attendez un instant, puis réessayez.',
    denied: 'Le Portal refuse cette recherche. Demandez l’accès à la personne qui le gère.',
    lost: 'Votre session est terminée. Reconnectez-vous, puis réessayez.',
    retry: 'Réessayer',
    blank: 'Carte vierge',
    blankNote: 'Le fond de carte de votre organisation, sans couche.',
    by: (owner: string) => owner && `Par ${owner}`,
    cancel: 'Annuler',
  },
  /** Why a map is not shown. */
  problems: {
    'session-lost': 'Votre session est terminée. Reconnectez-vous pour revoir la carte.',
    forbidden:
      'Vous n’avez pas accès à cette source. Demandez l’accès à la personne qui gère la carte, ou choisissez une autre carte.',
    'sign-in-needed':
      'Le serveur de cette carte demande une connexion, alors que MapStudio le lit comme un serveur public. Demandez à la personne qui gère MapStudio de vérifier ses réglages, ou choisissez une autre carte.',
    redirected:
      'Le serveur de cette carte renvoie vers une autre adresse, que MapStudio ne suit pas. Demandez à la personne qui gère MapStudio de mettre l’adresse finale dans ses réglages.',
    'not-found': 'Cette carte n’existe plus dans le Portal. Choisissez une autre carte.',
    unreachable: 'La carte ne répond pas. Réessayez dans un instant.',
    'too-slow':
      'Cette carte n’est pas arrivée à temps : un de ses serveurs est lent, ou elle a beaucoup de données à charger. Réessayez. Si cela continue, masquez des couches dans le Portal.',
    'too-heavy':
      'Cette carte a pris trop de temps à se dessiner. Réessayez dans un instant. Si cela recommence, masquez dans le Portal les couches les moins utiles.',
    'context-lost': 'Le navigateur a cessé de dessiner cette carte. Réessayez.',
    unsupported:
      'MapStudio ne peut pas donner une échelle à cette carte, ou ne connaît pas sa version. Choisissez une carte en deux dimensions, dans une projection locale en mètres ou en Web Mercator.',
    'sdk-missing':
      'Un fichier nécessaire aux cartes manque dans MapStudio. Rechargez la page ; si cela continue, prévenez la personne qui gère MapStudio.',
    'print-failed': 'La carte n’a pas pu être imprimée. Réessayez dans un instant.',
    'print-size':
      'La carte imprimée n’a pas la taille demandée. Réessayez, puis prévenez la personne qui gère MapStudio.',
    absent:
      'Ce MapStudio est installé sans les cartes. Demandez-les à la personne qui gère MapStudio. Le reste de la page se modifie comme d’habitude.',
    'no-webgl':
      'Ce navigateur ne peut pas afficher les cartes. Activez l’accélération graphique dans ses réglages, ou demandez de l’aide à votre service informatique.',
  } satisfies Record<MapProblem, string>,
  /** Which layer is missing, or not whole, and why. */
  layer: (title: string, problem: LayerProblem) =>
    `La couche « ${title || 'sans nom'} » manque ou est incomplète : ${layerProblems[problem]}`,
};
