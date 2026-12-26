import type { PolicyProblem, PrintProblemKind } from '@mapstudio/core';

const layer = (title: string) => `la couche « ${title || 'sans nom'} »`;
// Never rounded down: it would say that a map as heavy as the limit is too heavy.
export const megabytes = (bytes: number) =>
  `${(Math.ceil((bytes / 1024 / 1024) * 10) / 10).toLocaleString('fr')} Mo`;
// After the name of the layer. What is told here cannot be printed as the screen shows it.
const lost = {
  'layer-type': 'est d’un type que l’impression ne connaît pas',
  group: 'est un groupe avec un effet ou un mélange de couleurs',
  renderer: 'a un style que l’impression ne connaît pas',
  theme: 'a un style que l’impression ne connaît pas',
  'blend-mode': 'a un mélange de couleurs que l’impression ne connaît pas',
  'effect-and-blend': 'a un effet et un mélange de couleurs à la fois',
  'pixel-filter': 'a un filtre d’image',
  'turned-image': 'serait une image tournée avec la carte, avec ses étiquettes ou ses symboles',
} satisfies Partial<Record<PrintProblemKind, string>>;
// After the name of the layer too: whatever hides it on the page, its server gives its rows.
const refused: Record<PolicyProblem['kind'], string> = {
  protected:
    'a des petits nombres que MapStudio doit cacher, même si elle est masquée. Retirez-la de la carte dans le Portal, ou choisissez une autre carte.',
  'unknown-source':
    'est sur le serveur d’une couche protégée, et MapStudio ne sait pas ce qu’elle montre. Retirez-la de la carte dans le Portal.',
  'unreadable-source':
    'ne peut pas être vérifiée : l’adresse d’un indicateur protégé est illisible. Prévenez la personne qui gère les indicateurs.',
  'other-layer':
    'n’est plus celle que vous aviez réglée. Choisissez de nouveau la carte, puis refaites ce réglage.',
  type: 'a un type de carte que son gestionnaire ne permet pas. Changez son style.',
  palette: 'a des couleurs que son gestionnaire ne permet pas. Changez son style.',
  size: 'a des symboles d’une taille que son gestionnaire ne permet pas. Changez son style.',
  label:
    'a des étiquettes que son gestionnaire ou le serveur d’impression ne permet pas. Changez leur champ ou leur police.',
  filter: 'est filtrée sur un champ que son gestionnaire ne permet pas. Changez ce filtre.',
  expert: 'a un style écrit à la main, que son gestionnaire ne permet pas. Changez son style.',
};

/** The export of a page with maps: loaded on demand, with the maps or with the dialog. */
export const printTexts = {
  /** Of the button, and in the history. */
  hide: 'Masquer la couche',
  hideOne: (block: string) => `Masquer la couche du bloc ${block}`,
  retry: 'Réessayer',
  preview: {
    title: 'Aperçu avant impression',
    page: 'Page imprimée',
    grey: 'En gris',
    printer: 'Avec les fonds perdus et les traits de coupe de l’imprimeur',
    waiting: 'Aperçu en cours',
    failed: 'Cette carte ne sera pas imprimée',
    ready: 'L’aperçu est prêt.',
    refused: 'Cette page ne peut pas être exportée ainsi.',
    close: 'Fermer',
  },
  steps: {
    page: 'Étape 1 sur 4 : les cartes et les graphiques de la page se terminent.',
    map: (at: number, of: number) => `Étape 2 sur 4 : impression des cartes, ${at} sur ${of}.`,
    compose: 'Étape 3 sur 4 : composition de la page.',
    file: 'Étape 4 sur 4 : fabrication du fichier.',
  },
  lost: (title: string | null, kind: PrintProblemKind) => {
    const why = lost[kind as keyof typeof lost] ?? 'ne peut pas être imprimée ainsi';
    if (title === null)
      return 'le fond de carte en gris ne peut pas être imprimé sur une carte tournée. Retirez le gris ou la rotation.';
    return `${layer(title)} ${why} : elle manquerait ou serait fausse dans le fichier. Masquez-la, ou changez-la dans le Portal.`;
  },
  asImage: (title: string | null) =>
    title === null
      ? 'le fond de carte sera une image dans le fichier : il peut être moins net une fois agrandi.'
      : `${layer(title)} sera une image dans le fichier : elle peut être moins nette une fois agrandie.`,
  toCheck: (title: string) => `${layer(title)} a un style à vérifier dans le fichier.`,
  refused: (title: string, kind: PolicyProblem['kind']) => `${layer(title)} ${refused[kind]}`,
  background: 'le fond de carte',
  noService:
    'aucun service d’impression de confiance n’est réglé. Demandez à la personne qui gère MapStudio d’en choisir un.',
  changed:
    'cette carte a changé dans le Portal depuis son ouverture. La page vient de l’actualiser : regardez-la, puis exportez de nouveau.',
  late: 'cette carte met trop de temps à se dessiner. Vérifiez votre connexion, puis réessayez.',
  moving:
    'cette carte a encore changé pendant son impression. Attendez qu’elle ne bouge plus, puis exportez de nouveau.',
  /** Of a map whose legend, or scale, is under a later map. */
  around:
    'sa légende, son échelle ou ses mentions sont sous une autre carte, et passeraient dessus dans le fichier. Écartez les deux cartes, ou changez l’ordre des blocs.',
  failed: (problem: string, title: string | null) =>
    title === null ? problem : `${problem} Couche en cause : « ${title || 'sans nom'} ».`,
  tooHeavy: (bytes: number, most: number) =>
    `cette carte pèse ${megabytes(bytes)} une fois imprimée, plus que les ${megabytes(most)} permis. Donnez-lui un fond vectoriel, retirez son fond, ou réduisez son cadre.`,
  tooHeavyTogether: (total: number, most: number, heaviest: string) =>
    `les cartes pèsent ${megabytes(total)} ensemble, plus que les ${megabytes(most)} permis. Les plus lourdes : ${heaviest}. Donnez-leur un fond vectoriel, ou retirez leur fond.`,
  weight: (name: string, bytes: number) => `${name} (${megabytes(bytes)})`,
};
