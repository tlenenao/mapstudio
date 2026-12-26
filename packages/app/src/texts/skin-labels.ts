import type { Labels } from '../admin/fields.ts';

const invalid = 'Une couleur s’écrit avec « # » et six signes, par exemple #1f5a96.';
const FONTS = {
  'Source Sans 3': 'Source Sans 3, sans empattements',
  'Source Serif 4': 'Source Serif 4, à empattements',
};

/** Of the form of a skin, which loads on demand. */
export const skinLabels: Labels = {
  name: { label: 'Nom', help: 'Celui que l’on lit dans la liste des habillages.' },
  id: {
    label: 'Identifiant',
    help: 'Il est rempli à partir du nom. Il ne change plus après la première publication.',
    invalid:
      'Des lettres minuscules sans accent, des chiffres et des tirets, 64 caractères au plus. Le premier est une lettre ou un chiffre.',
  },
  base: {
    label: 'Style de la page',
    help: 'Les bandeaux, les traits et les marges. Les couleurs et les polices sont celles de la charte.',
    options: { editorial: 'Éditorial', institutional: 'Institutionnel', sober: 'Sobre' },
  },
  charter: { label: 'Charte' },
  'charter.colors': {
    label: 'Couleurs',
    help: 'Une couleur trop claire est assombrie dans les textes et les traits, pour rester lisible.',
  },
  'charter.colors.primary': { label: 'Couleur principale', invalid },
  'charter.colors.accent': { label: 'Accent', invalid },
  'charter.colors.good': { label: 'Bonne nouvelle', invalid },
  'charter.colors.bad': { label: 'Mauvaise nouvelle', invalid },
  'charter.colors.neutrals': {
    label: 'Gris',
    help: 'Six couleurs, une par ligne, de la plus claire à la plus foncée.',
    invalid: `Il faut six couleurs, une par ligne. ${invalid}`,
    isLong: true,
  },
  'charter.series': {
    label: 'Couleurs des graphiques',
    help: 'Huit couleurs, une par ligne. Le style Institutionnel les utilise toutes.',
    invalid: `Il faut huit couleurs, une par ligne. ${invalid}`,
    isLong: true,
  },
  'charter.fonts': { label: 'Polices' },
  'charter.fonts.title': { label: 'Titres', options: FONTS },
  'charter.fonts.body': { label: 'Textes', options: FONTS },
  logo: { label: 'Logo' },
};
