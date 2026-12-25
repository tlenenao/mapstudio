import type { SvgProblem } from '@mapstudio/core';
import type { FailureCode } from '../persistence/api.ts';

const SILENT = 'MapStudio ne répond pas. Vérifiez votre connexion, puis réessayez.';
const asPng = (why: string) => `${why} Enregistrez-le en PNG, puis choisissez ce fichier.`;

// Of the pictograms, images, shapes and QR codes. On demand, with them.
export const objectTexts = {
  loading: 'Chargement…',
  retry: 'Réessayer',
  /** After the name of the block and a colon. */
  problems: {
    loading: 'chargement en cours.',
    pictogram: 'ce pictogramme n’a pas pu être chargé.',
    gonePictogram: 'ce pictogramme n’existe plus. Choisissez-en un autre.',
    image: 'l’image n’a pas pu être chargée.',
    goneImage: 'l’image n’existe plus. Choisissez-la de nouveau.',
    noImage: 'aucune image n’est choisie. Choisissez-en une, ou retirez le bloc.',
    signedOut: 'l’image ne peut être lue que dans une session ouverte.',
    tooManyImages: 'cette page a trop d’images. Vingt au plus : retirez-en une.',
    tooHeavy: 'les images de cette page sont trop lourdes ensemble. Réduisez leur cadre, ou retirez-en une.',
    tooDetailed: 'les dessins de cette page ont trop de détails ensemble. Remplacez celui-ci par un PNG.',
    blurred: (density: number) =>
      `l’image n’a que ${density} points par pouce à cette taille : elle peut paraître floue. Réduisez son cadre, ou choisissez une image plus grande.`,
    cut: 'une forme de ce dessin dépasse du cadrage : sa partie cachée reste dans le fichier exporté. Si personne ne doit la voir, choisissez plutôt un PNG.',
    smallQr:
      'le QR code est trop petit pour être lu facilement. Agrandissez le bloc, ou raccourcissez l’adresse.',
  },
  qrAlt: (url: string) => `QR code vers ${url}`,
  file: {
    drop: 'Vous pouvez aussi déposer le fichier ici, ou le coller avec Ctrl+V.',
  },
  pictogram: {
    search: 'Rechercher un pictogramme',
    hint: 'Un mot, par exemple « maison ».',
    list: 'Pictogrammes',
    searching: 'Recherche…',
    count: (count: number, shown: number) =>
      count === 0
        ? 'Aucun pictogramme pour ces mots.'
        : `${count} pictogramme${count > 1 ? 's' : ''}${shown < count ? `, les ${shown} premiers affichés` : ''}`,
    failed: 'Les pictogrammes n’ont pas pu être chargés.',
    tint: 'Couleur',
    tints: { text: 'Celle du texte', muted: 'Grise', primary: 'Principale', accent: 'Accent' },
  },
  image: {
    choose: 'Choisir une image',
    replace: 'Remplacer l’image',
    logo: 'Mettre le logo de l’organisation',
    kinds: 'PNG, JPEG, WebP ou SVG.',
    sending: 'Envoi de l’image…',
    sent: 'L’image est prête.',
    unreadable: 'Ce fichier n’est pas une image lisible. Choisissez un PNG, un JPEG, un WebP ou un SVG.',
    tooLarge: 'Cette image est trop grande. Réduisez-la, puis choisissez-la de nouveau.',
    failures: {
      quota: 'Vous avez envoyé trop d’images. Attendez un peu, puis réessayez.',
      'too-large': 'Cette image est trop lourde pour MapStudio. Réduisez-la, puis réessayez.',
      unauthenticated: 'Votre session a expiré. Reconnectez-vous, puis réessayez.',
      offline: SILENT,
      unavailable: SILENT,
    } satisfies Partial<Record<FailureCode, string>>,
    refused: 'MapStudio a refusé cette image. Essayez avec un PNG ou un JPEG.',
    ignored: 'Certaines indications de ce dessin ont été laissées de côté : vérifiez le résultat.',
    drawing: {
      script: asPng('Ce SVG contient un programme : il est refusé.'),
      external: asPng('Ce SVG va chercher quelque chose ailleurs : il est refusé.'),
      gradient: asPng('Ce SVG contient un dégradé ou un motif que MapStudio ne dessine pas.'),
      clip: asPng('Ce SVG contient un découpage que MapStudio ne dessine pas.'),
      image: asPng('Ce SVG contient une photo.'),
      opacity: asPng('Ce SVG contient de la transparence que MapStudio ne dessine pas.'),
      text: asPng('Ce SVG contient du texte. Transformez-le en tracés, ou changez de format.'),
      'too-complex': asPng('Ce SVG contient trop de détails.'),
      'not-svg': 'Ce fichier n’est pas un SVG lisible. Choisissez-en un autre, ou un PNG.',
    } satisfies Record<SvgProblem, string>,
    crop: 'Cadrage',
    cropHint:
      'Dessinez un rectangle sur l’image, ou déplacez-le. Au clavier : flèches pour déplacer, Maj et flèches pour changer la taille, + et − pour agrandir ou réduire.',
    cropped: (width: number, height: number) =>
      `Cadrage : ${width} % de la largeur, ${height} % de la hauteur`,
    closer: 'Cadrer plus serré',
    wider: 'Cadrer plus large',
    whole: 'Image entière',
    fill: 'Remplir le cadre',
    tone: 'Couleurs',
    tones: { original: 'D’origine', monochrome: 'Une seule teinte, celle de l’habillage' },
    alt: 'Texte alternatif',
    altHint: 'Ce que montre l’image, pour les personnes qui ne la voient pas.',
    decorative: 'Image décorative',
    decorativeHint: 'Elle n’apprend rien : les lecteurs d’écran ne l’annoncent pas.',
    missing: 'Il manque un texte alternatif.',
    reduce: 'Réduire le cadre',
  },
  shape: {
    shape: 'Forme',
    shapes: { rectangle: 'Rectangle', frame: 'Cadre', line: 'Trait', arrow: 'Flèche' },
    paint: 'Remplissage',
    paints: { solid: 'Couleur unie', pattern: 'Motif', gradient: 'Dégradé' },
    pattern: 'Motif',
    patterns: { lines: 'Lignes', dots: 'Points' },
    color: 'Couleur',
    from: 'Première couleur',
    to: 'Deuxième couleur',
    direction: 'Sens',
    directions: { down: 'De haut en bas', right: 'De gauche à droite' },
    colors: {
      line: 'Trait de l’habillage',
      surface: 'Fond clair',
      text: 'Texte',
      muted: 'Gris',
      primary: 'Principale',
      accent: 'Accent',
    },
    automatic: 'Celle de l’habillage',
    other: 'Couleur d’un autre habillage',
  },
  qr: {
    address: 'Adresse de la page',
    hint: 'Elle commence par https://. Vérifiez qu’elle peut être publique : tout le monde pourra la lire.',
    wrong: 'Écrivez l’adresse d’une page web, par exemple https://atelier.example/bilan.',
    tooLong: 'Cette adresse est trop longue pour un QR code. Choisissez-en une plus courte.',
    add: 'Ajouter le QR code',
    cancel: 'Annuler',
    shown: 'Écrire l’adresse sous le QR code',
  },
};
