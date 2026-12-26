import type { Label } from '@mapstudio/core';

type Place = Label['placement'];
/** The symbols one by one, the labels and the JSON of a layer: loaded with the panel of a map. */
export const advancedTexts = {
  /** Why the policy, or the deployment, refuses a change. */
  refused: 'La politique de cette couche ne permet pas ce changement. Rien n’a changé.',
  charter: (i: number) => `Couleur ${i} de la charte`,
  symbols: {
    none: 'Choisissez une suggestion pour changer ses symboles un par un.',
    whole: 'Ce type de style n’a pas de symboles à changer un par un.',
    which: 'Symbole',
    unnamed: 'Autres',
    color: 'Couleur du symbole',
    transparency: 'Transparence du symbole (%)',
    size: 'Taille du symbole (points)',
    width: 'Épaisseur de la ligne (points)',
    outline: 'Contour du symbole',
    outlineColor: 'Couleur du contour',
    outlineWidth: 'Épaisseur du contour (points)',
    follows: 'La couleur ou la taille qui suit une valeur se règle plus haut, pour tous les symboles.',
    fixedColors: 'La politique de cette couche fixe les couleurs.',
    edited: 'Un changement de type, de classes ou de couleurs, plus haut, efface ces retouches.',
  },
  labels: {
    title: 'Étiquettes',
    shown: 'Étiquettes montrées',
    add: (field: string) => `Étiqueter avec « ${field} »`,
    noFont:
      'Aucune police n’est installée pour les étiquettes. Demandez à la personne qui gère MapStudio d’en ajouter une dans ses réglages.',
    noField: 'La politique de cette couche ne permet aucun champ dans les étiquettes.',
    unknownFont:
      'La police de ces étiquettes n’est plus proposée : l’export est bloqué. Choisissez une autre police.',
    missingFont: (font: string) =>
      `Les fichiers de la police ${font} manquent : les étiquettes attendent. Choisissez une autre police, ou prévenez la personne qui gère MapStudio.`,
    text: 'Texte de l’étiquette',
    formula: 'Une formule',
    expression: 'Formule Arcade',
    expressionHelp:
      'Par exemple : $feature.name + " €". Elle est essayée sur une entité, et n’est gardée que si elle marche.',
    trying: 'Essai de la formule…',
    example: (text: string) => (text ? `Exemple : ${text}` : 'Formule gardée. Elle n’écrit rien ici.'),
    tooLong: 'De 1 à 500 caractères.',
    elsewhere: 'Une étiquette ne lit que sa propre entité. L’ancien texte est gardé.',
    wrong: 'Cette formule ne marche pas sur une entité de la couche. L’ancien texte est gardé.',
    notTried: 'La couche n’a pas répondu : la formule n’a pas été essayée. L’ancien texte est gardé.',
    font: 'Police',
    bold: 'Gras',
    size: 'Taille sur le papier (points)',
    color: 'Couleur du texte',
    halo: 'Halo autour du texte',
    haloColor: 'Couleur du halo',
    haloWidth: 'Épaisseur du halo (points)',
    placement: 'Place',
    placements: {
      auto: 'Automatique',
      above: 'Au-dessus',
      center: 'Au centre',
      below: 'En dessous',
      right: 'À droite',
    } satisfies Record<Place, string>,
    once: 'Une par entité',
    closest: 'Échelle la plus proche, 1 :',
    farthest: 'Échelle la plus lointaine, 1 :',
    noLimit: 'Vide : pas de limite.',
    wrongScale: 'Un nombre positif. La plus proche ne dépasse pas la plus lointaine.',
    tooMany: (count: number, most: number) =>
      `Trop d’étiquettes : environ ${count} pour 100 cm², au lieu de ${most} au plus. Certaines ne seront pas écrites.`,
    upTo: (scale: string) => `Les montrer jusqu’à 1 : ${scale}`,
  },
  expert: {
    title: 'JSON (expert)',
    notLoaded: 'Le JSON n’est pas arrivé.',
    notAllowed: 'Écrire un rendu à la main n’est pas permis pour cette couche.',
    text: 'Rendu de la couche, en JSON',
    help: 'Le « renderer » d’ArcGIS. Rien ne change avant « Appliquer ». Les réglages simples sont alors perdus.',
    apply: 'Appliquer',
    applied: 'Rendu appliqué.',
    step: 'appliquer un rendu écrit à la main',
    refused: 'Ce rendu est refusé. Rien n’a changé.',
    tooLarge: 'Ce texte est trop long : 200 000 caractères au plus.',
    notJson: (line: number | null) =>
      line ? `Ce texte n’est pas du JSON : erreur à la ligne ${line}.` : 'Ce texte n’est pas du JSON.',
    codes: {
      'too-large': 'Ce rendu est trop grand, ou contient un caractère illisible.',
      'not-a-renderer': 'Ce JSON n’est pas un rendu : il commence par { "type": … }.',
      'groups-differ': 'uniqueValueGroups : ne dit pas la même chose que uniqueValueInfos. Retirez-le.',
    },
    unknown: (path: string) => `${path} : propriété inconnue.`,
    missing: (path: string) => `${path} : propriété absente.`,
    wrong: (path: string) => `${path} : valeur refusée.`,
    noField: (path: string, name: string) => `${path} : la couche n’a pas de champ « ${name} ».`,
    others: (count: number) => `Et ${count} ${count > 1 ? 'autres erreurs' : 'autre erreur'}.`,
    theme: (themes: readonly string[]) =>
      `authoringInfo : le thème « ${themes.join(', ')} » ne s’imprime pas comme à l’écran.`,
    obstacles: {
      field: 'Il lit un champ que la couche n’a pas.',
      geometry: 'Il dessine une autre forme que celle de la couche : points, lignes ou zones.',
      size: 'La politique de cette couche ne permet pas la taille de ses symboles.',
      expert: 'Écrire un rendu à la main n’est pas permis pour cette couche.',
    },
    otherObstacle: 'Une règle de MapStudio protège cette couche.',
  },
};
