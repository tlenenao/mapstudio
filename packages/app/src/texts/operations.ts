import type { QuotaKind } from '@mapstudio/core';

const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;
export const quotaKinds: Record<QuotaKind, string> = {
  exports: 'Exports par jour',
  'storage-mb': 'Images déposées, en Mo',
};

export const operationsTexts = {
  title: 'Exploitation',
  refresh: 'Actualiser',
  reading: 'Lecture en cours…',
  refreshed: 'Mesures relues.',
  unread: (cause: string) => `Les mesures n’ont pas pu être lues : ${cause}.`,
  readAt: (at: string) => `Lu ${at}.`,
  now: (running: number, size: string) =>
    `${running === 0 ? 'Aucun export en cours' : plural(running, 'export en cours', 'exports en cours')}. La base occupe ${size}.`,
  speeds: {
    caption: 'Temps mesurés',
    columns: ['Action', 'Mesures', 'Trois fois sur quatre', 'Budget'],
    help: (days: number) =>
      `Mesures anonymes des ${days} derniers jours. Les actions les plus éloignées de leur budget sont en tête.`,
    atMost: (time: string) => `${time} au plus`,
    over: (time: string) => `plus de ${time}`,
    within: (budget: string, share: string) => `Dans le budget de ${budget} (tenu ${share} des fois)`,
    beyond: (budget: string, share: string) => `Au-delà du budget de ${budget} (tenu ${share} des fois)`,
    noBudget: 'Pas de budget unique : il dépend du format',
    none: 'Pas encore de mesure',
  },
  failures: {
    caption: 'Échecs comptés',
    columns: ['Échec', 'Nombre'],
    none: (since: string) => `Aucun échec compté depuis le ${since}.`,
  },
  // The names of the service. One that is not here is shown as it is.
  names: {
    open: 'Ouvrir une page de MapStudio',
    interaction: 'Geste le plus lent d’une visite',
    query: 'Lire des données',
    'export-pdf': 'Exporter en PDF',
    'export-pdf-accessible': 'Exporter en PDF accessible',
    'export-pdf-printer': 'Exporter en PDF pour imprimeur',
    'export-png': 'Exporter en PNG',
    'export-svg': 'Exporter en SVG',
    'error-library': 'Erreur dans la bibliothèque',
    'error-editor': 'Erreur dans l’éditeur',
    'error-admin': 'Erreur dans l’administration',
    'error-other': 'Erreur sur un autre écran',
    'export-failed-busy': 'Export refusé : trop de demandes à la fois',
    'export-failed-export-timeout': 'Export abandonné : trop long',
    'export-failed-unavailable': 'Export impossible : moteur de rendu indisponible',
    'export-failed-map-refused': 'Export refusé : carte inutilisable',
    'export-failed-style-refused': 'Export refusé : style de carte non permis',
    'export-failed-too-large': 'Export refusé : page trop lourde',
    'export-failed-invalid': 'Export refusé : page non valide',
    'export-failed-unsupported': 'Export refusé : sorte de fichier inconnue',
  } as Record<string, string>,
  quotas: {
    title: 'Quotas',
    caption: 'Quotas en vigueur',
    columns: ['Personne', 'Quota', 'Limite', 'Action'],
    help: 'Le quota d’une personne passe avant celui de tout le monde. Une limite plus basse n’efface rien.',
    everyone: 'Tout le monde',
    kinds: quotaKinds,
    forbidden: (value: string) => `${value} (interdit)`,
    atStart: 'Réglage de départ',
    remove: 'Retirer',
    removeOne: (kind: QuotaKind, username: string) =>
      `Retirer le quota « ${quotaKinds[kind]} » de ${username || 'tout le monde'}`,
    change: 'Changer un quota',
    name: 'Nom de la personne (facultatif)',
    nameHelp:
      'Vide : pour tout le monde. MapStudio ne vérifie pas ce nom auprès du Portal : écrivez-le comme dans le Portal, majuscules comprises.',
    nameTooLong: 'Écrivez 128 caractères au plus.',
    kind: 'Quota',
    limit: 'Limite',
    limitHelp: 'Zéro interdit.',
    badLimit: 'Écrivez un nombre entier entre 0 et 100 000.',
    save: 'Enregistrer le quota',
    saving: 'Enregistrement…',
    saved: 'Quota enregistré.',
    removed: 'Quota retiré.',
    refused: (cause: string) => `Le quota n’a pas été changé : ${cause}.`,
    readAgain:
      'MapStudio n’a pas confirmé le changement. Le tableau vient d’être relu : regardez-le avant de recommencer.',
    notReadAgain:
      'MapStudio n’a pas confirmé le changement, et le tableau n’a pas pu être relu. Le prochain essai le relira d’abord.',
  },
};
