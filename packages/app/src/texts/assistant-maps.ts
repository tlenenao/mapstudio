import type { Hue, Period, StyleChange } from '@mapstudio/core';
import { periodText } from './assistant.ts';
import { panelTexts } from './map-panel.ts';

const hues: Record<Hue, string> = {
  ...{ red: 'rouge', orange: 'orange', yellow: 'jaune', lime: 'vert clair', green: 'vert' },
  ...{ teal: 'bleu-vert', cyan: 'cyan', blue: 'bleu', indigo: 'indigo', purple: 'violet' },
  ...{ magenta: 'magenta', pink: 'rose' },
};
function styleText(change: StyleChange, nameOf: (field: string) => string): string {
  const { types, methods, settings } = panelTexts;
  switch (change.set) {
    case 'type':
      return types[change.to].toLowerCase();
    case 'field':
      return `champ « ${nameOf(change.to)} »`;
    case 'method':
      return `méthode « ${methods[change.to]} »`;
    case 'classes':
      return settings.count(change.to);
    case 'palette': {
      const { to } = change;
      return to === 'sequential' || to === 'diverging' || to === 'series'
        ? settings.palettes[to].toLowerCase()
        : `couleur la plus proche : ${hues[to]}`;
    }
    case 'reversed':
      return change.to ? 'couleurs inversées' : 'couleurs dans leur ordre';
    case 'opacity':
      return `transparence de ${Math.round(100 * (1 - change.to))} %`;
    case 'normalise':
      return change.to === null ? 'ne plus diviser' : `diviser par « ${nameOf(change.to)} »`;
  }
}
/** Why a change of a map is not done. */
export const mapReasons = {
  basemap: 'l’assistant ne change pas encore le fond de carte. Changez-le dans la carte du Portal.',
  labels:
    'l’assistant ne change pas encore les étiquettes. Affichez-les ou masquez-les dans les réglages avancés de la carte.',
  ownColors: (layer: string) =>
    `la couche « ${layer} » garde ses couleurs d’origine, que MapStudio ne sait pas passer en gris. Choisissez-lui d’abord un style, ou masquez-la.`,
  ownStyle: (layer: string) =>
    `la couche « ${layer} » a un style que MapStudio ne sait pas refaire. Choisissez-lui d’abord un type de carte ou un champ.`,
  fixedColors: (layer: string) =>
    `les couleurs de la couche « ${layer} » sont imposées : elle ne peut pas passer en gris.`,
};

/** What a step does beside what its label says. */
export const mapNotes = {
  retouched: 'Des symboles ont été retouchés à la main. Cette étape efface ces retouches.',
  replaced: 'Le style d’origine de la couche est remplacé.',
  unfiltered: `Le style garde les valeurs calculées avant ce filtre. « ${panelTexts.settings.refresh} », dans les réglages de la carte, les recalcule.`,
};

/** As `labels` of the assistant. */
export const mapLabels = {
  style: (layer: string, change: StyleChange, nameOf: (field: string) => string) =>
    `Couche « ${layer} » : ${styleText(change, nameOf)}`,
  useStyle: (layer: string, style: string) => `Couche « ${layer} » : style « ${style} »`,
  // `replaced`: the filter that goes away.
  filter: (layer: string, what: string, replaced: string | null) =>
    `Filtrer la couche « ${layer} », ${what}${replaced === null ? '' : `, à la place de : ${replaced}`}`,
  // Always this one, and not that of the page.
  period: (period: Period) => periodText(period),
  inGrey: (map: string) => `Passer « ${map} » en noir et blanc`,
  basemap: (map: string) => `Changer le fond de « ${map} »`,
  labels: (map: string) => `Changer les étiquettes de « ${map} »`,
};
