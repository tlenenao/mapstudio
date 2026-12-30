import type { AuditAction } from '@mapstudio/core';
import { quotaKinds } from './operations.ts';
import { outputs } from './outputs.ts';

const acts: Record<AuditAction, string> = {
  export: 'Export',
  share: 'Partage',
  unshare: 'Fin de partage',
  edition: 'Édition figée',
  series: 'Série',
  'model-share': 'Partage d’un modèle',
  'model-promote': 'Modèle de l’organisation',
  'model-withdraw': 'Retrait d’un modèle de l’organisation',
  'model-delete': 'Suppression d’un modèle de l’organisation',
  transfer: 'Transfert',
  'delete-forever': 'Suppression définitive',
  quota: 'Quota réglé',
  'quota-remove': 'Quota retiré',
};
type Value = string | number | boolean;
const details: Record<string, (value: Value) => string> = {
  output: (value) => {
    if (value === 'zip') return 'Atlas, un PDF par entité (ZIP)';
    return Object.hasOwn(outputs, String(value)) ? outputs[value as keyof typeof outputs] : `${value}`;
  },
  revision: (value) => `révision ${value}`,
  group: (value) => `groupe ${value}`,
  canEdit: (value) => (value ? 'avec modification' : 'en lecture seule'),
  pages: (value) => `${value} ${Number(value) > 1 ? 'pages' : 'page'}`,
  from: (value) => `de ${value}`,
  to: (value) => `à ${value}`,
  editions: (value) => `${value} ${Number(value) > 1 ? 'éditions figées' : 'édition figée'}`,
  kind: (value) =>
    Object.hasOwn(quotaKinds, String(value)) ? quotaKinds[value as keyof typeof quotaKinds] : `${value}`,
  username: (value) => `pour ${value || 'tout le monde'}`,
  value: (value) => `limite ${value}`,
};

export const auditTexts = {
  title: 'Journal d’audit',
  about:
    'Qui a fait quoi, et quand. Le journal ne contient ni titre, ni donnée. Personne ne peut le modifier depuis MapStudio.',
  act: 'Acte',
  every: 'Tous les actes',
  acts,
  // Perhaps written by another version of the service.
  actOf: (action: string) => (Object.hasOwn(acts, action) ? acts[action as AuditAction] : action),
  detailOf: (detail: Record<string, Value>) =>
    Object.entries(detail)
      .map(([name, value]) => (Object.hasOwn(details, name) ? details[name]?.(value) : `${name} : ${value}`))
      .join(' · '),
  at: 'Date',
  actor: 'Personne',
  target: 'Identifiant',
  detail: 'Détail',
  none: '—',
  empty: 'Aucune ligne.',
  shown: (count: number, hasMore: boolean) =>
    `${count} ${count > 1 ? 'lignes affichées' : 'ligne affichée'}${hasMore ? ', et d’autres à afficher' : ''}.`,
  more: 'Afficher la suite',
  notLoaded: (cause: string) => `Le journal n’a pas pu être lu : ${cause}.`,
} as const;
