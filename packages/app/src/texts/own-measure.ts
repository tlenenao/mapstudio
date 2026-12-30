/** The statistic that the author writes for one block, loaded with its fields. */
export const ownMeasureTexts = {
  title: 'Statistique propre à ce bloc',
  from: 'Couche et regroupements de',
  none: 'Aucune : l’indicateur du catalogue',
  current: (layer: string) => `Couche actuelle : ${layer}`,
  base: (name: string, layer: string) => `${name} (${layer})`,
  noBase:
    'Aucune couche du catalogue ne le permet : leurs services ont tous un seuil, et une statistique propre y montrerait ce qu’il cache.',
  hint: 'Toutes les lignes de la couche comptent, sans la condition de l’indicateur. Pour revenir au catalogue, choisissez un indicateur dans les réglages du bloc.',
  limits:
    'Un filtre, une série ou une autre répartition sont refusés. Une carte de la page qui dessine cette couche empêche l’export. Un modèle ne garde pas ce bloc, et un atlas le refuse.',
  neighbours:
    'Elle donne un seuil à sa couche. Les autres blocs de cette couche le suivront : leurs petites valeurs seront protégées, et ceux qui ont un filtre, un minimum, un maximum ou un second regroupement seront refusés.',
  unfiltered:
    'Le filtre, les séries et la référence de ce bloc sont retirés : une statistique propre n’en a pas.',
  name: 'Nom de la statistique',
  wrongName: 'Écrivez de 1 à 120 caractères.',
  measure: 'Calcul',
  measures: { count: 'Nombre de lignes', sum: 'Somme', mean: 'Moyenne', median: 'Médiane' },
  field: 'Champ',
  reading: 'Lecture des champs de la couche…',
  unread: 'Les champs de la couche n’ont pas pu être lus : seul le nombre de lignes est possible.',
  noField: 'Cette couche n’a pas de champ de nombres.',
  unit: 'Unité',
  wrongUnit: 'Écrivez 40 caractères au plus.',
  decimals: 'Décimales',
  threshold: 'Seuil : plus petit groupe montré',
  raised: (least: number) => `Le catalogue impose au moins ${least} : c’est ce seuil qui est appliqué.`,
  // Label of the history.
  step: 'changer la statistique propre d’un bloc',
};
