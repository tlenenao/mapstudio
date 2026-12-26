import type { Labels } from '../admin/fields.ts';
import { panelTexts } from './map-panel.ts';

const all = 'Aucune limite';
/** The policies of the layers, in the management screen: loaded on demand, with their form. */
export const policyLabels: Labels = {
  layer: {
    label: 'Adresse de la couche',
    help: 'Une politique par couche. Copiez son adresse, ou cherchez son service dans le Portal puis ajoutez le numéro de la couche : …/FeatureServer/0.',
    invalid:
      'Une adresse complète, qui commence par https:// et se termine par le numéro de la couche, sans « ? » ni « # ».',
  },
  id: {
    label: 'Identifiant',
    help: 'Un nom court pour retrouver cette politique. Il ne change plus après la première publication.',
    invalid:
      'Des lettres minuscules sans accent, des chiffres et des tirets, 64 caractères au plus. Le premier est une lettre ou un chiffre.',
  },
  types: {
    ...{ label: 'Types de style', none: all, some: 'Seulement ceux-ci' },
    empty: 'Aucun type choisi : tous les types de style sont interdits.',
  },
  'types.*': { label: 'Type', options: panelTexts.types },
  palettes: {
    ...{ label: 'Couleurs', none: all, some: 'Seulement celles-ci' },
    empty: 'Aucun choix : toutes les couleurs sont interdites.',
  },
  'palettes.*': {
    label: 'Couleurs',
    options: {
      sequential: panelTexts.settings.palettes.sequential,
      diverging: panelTexts.settings.palettes.diverging,
      series: panelTexts.settings.palettes.series,
      custom: panelTexts.settings.palettes.custom,
    },
  },
  size: {
    label: 'Taille des symboles',
    none: all,
    some: 'Entre deux tailles',
    invalid: 'La plus petite taille dépasse la plus grande.',
  },
  'size.min': { label: panelTexts.settings.smallest },
  'size.max': { label: panelTexts.settings.largest },
  labelFields: {
    label: 'Champs des étiquettes',
    help: 'Avec une limite, les étiquettes écrites par une formule sont refusées.',
    none: all,
    some: 'Seulement ceux-ci',
    empty: 'Aucun champ : aucune étiquette n’est permise.',
    inner: 'Noms des champs, un par ligne',
    isLong: true,
  },
  'labelFields.*': {
    label: 'Champ',
    invalid: 'Un nom de champ : des lettres sans accent, des chiffres et « _ ».',
  },
  filterFields: {
    label: 'Champs des filtres',
    none: all,
    some: 'Seulement ceux-ci',
    empty: 'Aucun champ : la couche ne peut pas être filtrée.',
    inner: 'Noms des champs, un par ligne',
    isLong: true,
  },
  'filterFields.*': {
    label: 'Champ',
    invalid: 'Un nom de champ : des lettres sans accent, des chiffres et « _ ».',
  },
  expert: { label: 'Permettre un rendu écrit à la main' },
  showsProtected: {
    label: 'Couche dont un indicateur masque les petits nombres',
    help: 'Sans accord ici, cette couche ne peut pas être montrée sur une carte : ses lignes diraient ce que l’indicateur masque. N’ajoutez un accord que si la personne responsable des données l’a donné.',
    item: 'Accord',
    add: 'Ajouter un accord',
  },
  'showsProtected.*.indicator': { label: 'Indicateur', invalid: 'L’identifiant d’un indicateur.' },
  'showsProtected.*.threshold': {
    label: 'Seuil accepté',
    help: 'Le seuil de l’indicateur au moment de l’accord. Si l’indicateur masque davantage plus tard, la couche est de nouveau protégée.',
  },
};
export const policyTexts = {
  search: 'Chercher un service dans le Portal',
  find: 'Chercher',
  searching: 'Recherche…',
  found: (count: number) =>
    count === 0 ? 'Aucun service trouvé.' : `${count} ${count > 1 ? 'services trouvés' : 'service trouvé'}.`,
  notFound: 'Le Portal n’a pas répondu. Réessayez, ou copiez l’adresse de la couche.',
  unnumbered:
    'Il manque le numéro de la couche : ajoutez-le à la fin de l’adresse, par exemple /0. Il termine l’adresse de la page de la couche.',
  untitled: 'Service sans titre',
  by: (owner: string) => `de ${owner}`,
  protected: (name: string, threshold: number) => `${name} (seuil ${threshold})`,
};
