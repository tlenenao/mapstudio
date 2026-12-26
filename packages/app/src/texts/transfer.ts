import type { TransferCounts } from '@mapstudio/core';

const some = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;
const all = ({ definitions, styles, assets, files, models }: TransferCounts) =>
  [
    some(definitions, 'infographie (corbeille comprise)', 'infographies (corbeille comprise)'),
    some(styles, 'style de carte', 'styles de carte'),
    some(assets, 'image', 'images'),
    some(files, 'fichier produit', 'fichiers produits'),
    some(models, 'modèle', 'modèles'),
  ].join(', ');

export const transferTexts = {
  title: 'Transférer les contenus d’une personne',
  about:
    'Pour une personne qui part, par exemple. Tout ce qu’elle possède change de propriétaire ; l’historique et le journal gardent les noms de ceux qui ont agi. Vous ne voyez pas ces contenus.',
  from: 'Compte qui donne',
  to: 'Compte qui reçoit',
  case: 'Le nom d’utilisateur du Portal, avec ses majuscules. Cette personne doit d’abord ouvrir MapStudio.',
  count: 'Compter ses contenus',
  counting: 'Comptage en cours…',
  has: (from: string, counts: TransferCounts) => `« ${from} » possède : ${all(counts)}.`,
  nothing: (from: string) => `« ${from} » ne possède rien : il n’y a rien à transférer.`,
  empty: 'Indiquez les deux comptes.',
  same: 'Les deux comptes sont les mêmes.',
  transfer: 'Transférer…',
  question: 'Transférer tous ces contenus ?',
  means: (from: string, to: string) =>
    `Tout ce que possède « ${from} » appartiendra à « ${to} ». Le travail en cours de « ${from} » sera arrêté. Il n’y a pas de bouton pour revenir en arrière.`,
  shared: (from: string) =>
    `Une infographie partagée avec un groupe de « ${from} » lui reste accessible par ce groupe.`,
  changed: (from: string) =>
    `Les contenus de « ${from} » ont changé depuis le comptage. Rien n’a été transféré.`,
  confirm: (to: string) => `Transférer à « ${to} »`,
  cancel: 'Annuler',
  transferring: 'Transfert en cours…',
  done: (from: string, to: string, counts: TransferCounts) =>
    `Transféré de « ${from} » à « ${to} » : ${all(counts)}.`,
  stranger: (name: string) =>
    `« ${name} » est inconnu de MapStudio. Cette personne doit d’abord ouvrir MapStudio. Vérifiez aussi les majuscules.`,
  notCounted: (cause: string) => `Les contenus n’ont pas pu être comptés : ${cause}.`,
  notDone: (cause: string) => `Rien n’a été transféré : ${cause}.`,
  unsure:
    'MapStudio n’a pas confirmé le transfert : il est peut-être fait. Comptez de nouveau avant de recommencer.',
} as const;
