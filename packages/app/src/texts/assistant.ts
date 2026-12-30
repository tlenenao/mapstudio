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

export function periodText(period: Period): string {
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

/** In the palette of commands. */
export const bar = {
  ask: (request: string) => `Demander à l’assistant : « ${request} »`,
  about: (names: string) => `À propos de : ${names}`,
};

/** Beside the page, where the person writes. */
export const panel = {
  title: 'Assistant',
  about: 'Assistant automatique. Il peut se tromper : relisez avant d’exporter.',
  simulated: 'Réponses d’exemple.',
  request: 'Votre demande',
  send: 'Envoyer',
  tooLong: (max: number) => `Votre demande est trop longue : ${max} caractères au plus.`,
  thinking: 'L’assistant prépare sa réponse…',
  stop: 'Arrêter',
  close: 'Fermer l’assistant',
  unproven: 'Phrase de l’assistant, non vérifiée.',
  noFact: 'Les données de la page ne le disent pas.',
  early: 'Les données de la page n’étaient pas encore arrivées. Redemandez dans un instant.',
  failed:
    'Des données de la page ne sont pas arrivées. Rechargez l’application, puis redemandez. Si cela recommence, prévenez la personne qui gère MapStudio.',
  changed: 'Les données ont changé depuis : cette phrase ne parle pas de la page affichée.',
  arriving: 'Les données de la page arrivent : cette phrase parle de celles d’avant.',
  choices: 'Réponses proposées',
  lasting: 'Ce texte ne changera pas avec les données.',
  outdated:
    'Un texte cite un chiffre que la page proposée ne donne pas. Retirez ce texte, ou refaites votre demande.',
  proposal: 'Proposition',
  incomplete: 'La proposition est incomplète. Appliquez-la, puis demandez la suite.',
  asksNext: 'L’assistant demandera ensuite :',
  apply: 'Appliquer',
  oneByOne: 'Action par action',
  allAtOnce: 'Toutes les actions',
  cancel: 'Annuler',
  impossible: (rank: number) => `Action ${rank}`,
  refused: 'Ne peut plus s’appliquer',
  nothing: 'Aucune de ces actions ne peut s’appliquer à la page.',
  noneChosen: 'Cochez au moins une action.',
  readOnly: 'Lecture seule : la proposition ne peut pas être appliquée.',
  removed: (count: number) => (count > 1 ? `${count} blocs supprimés :` : 'Bloc supprimé :'),
  changes: 'Chiffres qui changent :',
  change: (name: string, before: string, after: string) => `${name} : ${before} → ${after}`,
  protected: 'Donnée protégée',
  applied: (count: number) =>
    count > 1
      ? `${count} modifications appliquées. Elles s’annulent une par une.`
      : 'Modification appliquée. Elle peut s’annuler.',
  notKept: 'La page a trop changé : ce qui était en cours n’a pas pu y être ajouté. Recommencez.',
  failures: {
    address: 'Votre demande semble contenir une adresse ou un mot de passe : retirez-le.',
    unavailable: 'L’assistant ne répond pas.',
    quota: 'Vous avez atteint la limite du jour.',
    'not-understood': 'L’assistant n’a pas trouvé comment répondre à cette demande.',
  },
  instead: 'Voici ce que MapStudio peut proposer.',
};

/** Labels of the history, 200 characters at most. Never a word of the model. */
export const labels = {
  addData: (type: DataBlock['type'], indicator: string, kind: ChartKind | null) =>
    `Ajouter le ${type === 'kpi' ? 'chiffre clé' : 'graphique'} « ${indicator} »${kind ? ` ${into(kind)}` : ''}`,
  addText: (role: WrittenRole) => `Ajouter ${written[role]}`,
  writeText: (name: string) => `Écrire le texte de « ${name} »`,
  remove: (name: string) => `Supprimer « ${name} »`,
  removeSeveral: (count: number) => `Supprimer ${count} blocs`,
  move: (name: string, slot: SlotId) => `Déplacer « ${name} » dans l’emplacement ${slots[slot]}`,
  resize: (name: string, span: Span) => `Redimensionner « ${name} » : ${size(span)}`,
  indicator: (name: string, indicator: string, isUnfiltered: boolean) =>
    `Passer « ${name} » à l’indicateur « ${indicator} »${isUnfiltered ? ', sans son filtre' : ''}`,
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
  // `missing`: the angle that was asked for, and that this subject cannot have. `isOfSeveral`: the document has other pages.
  create: (subject: string, angle: Angle, missing: Angle | null, isOfSeveral: boolean) =>
    `Remplacer toute la page, textes compris, par « ${subject} » : ${angles[angle]}${isOfSeveral ? ', avec la période, l’entité et le format du document' : ''}${missing ? ` (« ${angles[missing]} » n’est pas possible pour ce thème)` : ''}`,
  andOthers: (label: string, count: number) =>
    `${label}, et ${count > 1 ? `${count} autres changements` : 'un autre changement'}`,
  several: (count: number) => `${count} changements de l’assistant`,
};
