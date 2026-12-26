import type { Angle, ChartKind, Compare, GroupBy, Period, SlotId } from '@mapstudio/core';
import type { WrittenRole } from '../blocks/data-blocks.ts';
import type { DataBlock } from '../data/bindings.ts';
import type { Span } from '../editor/placement.ts';
import { size, slots, texts } from '../texts.ts';

const { kinds, units, periods } = texts.blocks;
const long = new Intl.DateTimeFormat('fr', { dateStyle: 'long', timeZone: 'UTC' });
const dayOf = (day: string) => long.format(Date.parse(day)).replace(/^1 /, '1er ');
export const into = (kind: ChartKind) => `en ${kinds[kind].toLowerCase()}`;
// With their article.
const written: Record<WrittenRole, string> = {
  overline: 'un sur-titre',
  title: 'un titre',
  subtitle: 'un sous-titre',
  standfirst: 'un chapô',
  body: 'un texte',
  takeaways: 'un à retenir',
  quote: 'une citation',
  note: 'une note de méthode',
  sources: 'des sources',
  summary: 'un sommaire',
  method: 'des notes de méthode',
};

export const angles: Record<Angle, string> = {
  overview: 'vue d’ensemble',
  change: 'évolution',
  comparison: 'comparaison',
  ranking: 'classement',
  place: 'répartition par lieu',
  figure: 'chiffre clé',
  portrait: 'portrait',
  reference: 'référence complète',
};

function periodText(period: Period): string {
  switch (period.kind) {
    case 'last-complete':
      return periods[period.unit].toLowerCase();
    case 'last-months':
      return period.count > 1 ? `${period.count} derniers mois` : 'dernier mois';
    case 'year':
      return `année ${period.year}`;
    case 'between':
      return `du ${dayOf(period.from)} au ${dayOf(period.to)}`;
  }
}

/** Beside the page that is proposed. */
export const preview = {
  title: 'Aperçu de la proposition',
  loading: 'L’aperçu se prépare…',
  ready: (missing: readonly string[]) =>
    `Aperçu prêt.${missing.length > 0 ? ` Données manquantes : ${missing.join(', ')}.` : ''}`,
  large: 'Agrandir l’aperçu',
  whole: 'Voir la page entière',
  failed: 'L’aperçu n’a pas pu être dessiné. Réessayez, ou annulez la proposition.',
  marks: { added: 'Ajouté', changed: 'Modifié' },
  map: 'Carte, dessinée dans l’éditeur',
  missing: 'Non disponible',
};

/** Labels of the history, 200 characters at most. Never a word of the model. */
export const labels = {
  addData: (type: DataBlock['type'], indicator: string, kind: ChartKind | null) =>
    `Ajouter le ${type === 'kpi' ? 'chiffre clé' : 'graphique'} « ${indicator} »${kind ? ` ${into(kind)}` : ''}`,
  addText: (role: WrittenRole) => `Ajouter ${written[role]}`,
  remove: (name: string) => `Supprimer « ${name} »`,
  removeSeveral: (count: number) => `Supprimer ${count} blocs`,
  move: (name: string, slot: SlotId) => `Déplacer « ${name} » dans l’emplacement ${slots[slot]}`,
  resize: (name: string, span: Span) => `Redimensionner « ${name} » : ${size(span)}`,
  indicator: (name: string, indicator: string) => `Passer « ${name} » à l’indicateur « ${indicator} »`,
  chart: (name: string, kind: ChartKind) => `Passer « ${name} » ${into(kind)}`,
  byDimension: (name: string, dimension: string, { limit }: Extract<GroupBy, { kind: 'dimension' }>) =>
    `Regrouper « ${name} » par « ${dimension} », ${limit} groupes au plus`,
  byTime: (name: string, { unit }: Extract<GroupBy, { kind: 'time' }>) =>
    `Regrouper « ${name} » par ${units[unit]}`,
  compare: (name: string, compare: Compare) =>
    ({
      none: `Retirer la comparaison de « ${name} »`,
      'previous-period': `Comparer « ${name} » à la période précédente`,
      'previous-year': `Comparer « ${name} » à la même période, un an avant`,
    })[compare],
  period: (name: string, period: Period) => `Période de « ${name} » : ${periodText(period)}`,
  // Its name is not in the definition, and its code says nothing to a person.
  entity: (name: string) => `Changer l’entité de « ${name} »`,
  noEntity: (name: string) => `Ne plus limiter « ${name} » à une entité`,
  pagePeriod: (period: Period) => `Période de la page : ${periodText(period)}`,
  pageEntity: 'Changer l’entité de la page',
  noPageEntity: 'Ne plus limiter la page à une entité',
  // `missing`: the angle that was asked for, and that this subject cannot have.
  create: (subject: string, angle: Angle, missing: Angle | null) =>
    `Remplacer toute la page, textes compris, par « ${subject} » : ${angles[angle]}${missing ? ` (« ${angles[missing]} » n’est pas possible pour ce thème)` : ''}`,
  andOthers: (label: string, count: number) =>
    `${label}, et ${count > 1 ? `${count} autres changements` : 'un autre changement'}`,
  several: (count: number) => `${count} changements de l’assistant`,
};
