import type { BlockType, FormatId, SlotId } from '@mapstudio/core';

const slots: Record<SlotId, string> = {
  banner: 'bandeau',
  hero: 'chiffre',
  main: 'principal',
  side: 'latéral',
  footer: 'pied',
};
const types: Record<BlockType, string> = {
  text: 'texte',
  kpi: 'chiffre clé',
  chart: 'graphique',
  map: 'carte',
  table: 'tableau',
  pictogram: 'pictogramme',
  image: 'image',
  shape: 'forme',
};
const formats: Record<FormatId, string> = {
  'a4-portrait': 'A4 portrait',
  'a4-landscape': 'A4 paysage',
  'a3-portrait': 'A3 portrait',
  'a3-landscape': 'A3 paysage',
  square: 'Carré, 1080 × 1080',
  story: 'Vertical, 1080 × 1920',
  slide: 'Diapositive, 1920 × 1080',
  banner: 'Bandeau, 1500 × 500',
};
const changes = (count: number) => (count > 1 ? `${count} modifications` : 'Une modification');
const size = ({ cols, rows }: { cols: number; rows: number }) =>
  `${cols} colonne${cols > 1 ? 's' : ''} sur ${rows} rangée${rows > 1 ? 's' : ''}`;

// Every text of the interface.
export const texts = {
  loading: 'Chargement…',
  library: {
    title: 'Bibliothèque',
    format: 'Format',
    formats,
    create: 'Nouvelle infographie',
    creating: 'Création en cours…',
    empty: 'Aucune infographie pour l’instant. Choisissez un format, puis créez la première.',
    list: 'Vos infographies',
    changed: (at: string) => `modifiée ${at}`,
    more: 'Afficher la suite',
    remove: 'Supprimer',
    removeOne: (title: string) => `Supprimer « ${title} »`,
    removeTitle: 'Supprimer cette infographie ?',
    removeText: (title: string) => `« ${title} » disparaîtra de votre bibliothèque.`,
    removed: (title: string) => `« ${title} » est supprimée.`,
    cancel: 'Annuler',
    retry: 'Réessayer',
    notLoaded: 'La bibliothèque n’a pas pu être lue : MapStudio ne répond pas.',
    notRemoved: 'La suppression n’a pas été confirmée : MapStudio ne répond pas.',
    notCreated: 'L’infographie n’a pas été créée : MapStudio a refusé la demande.',
    perhapsCreated:
      'MapStudio n’a pas confirmé la création : l’infographie existe peut-être déjà. Regardez la liste avant de recommencer.',
  },
  save: {
    at: (time: string) => `à ${time}`,
    on: (day: string, time: string) => `le ${day} à ${time}`,
    opening: 'Ouverture…',
    notOpened: 'Non ouverte',
    saved: (at: string) => `Enregistré ${at}`,
    saving: 'Enregistrement…',
    local: 'Enregistré sur cet appareil',
    offline: 'Enregistré sur cet appareil. MapStudio ne répond pas, nouvel essai automatique.',
    offlineUnwritten: 'Non enregistré. MapStudio ne répond pas : gardez cette page ouverte.',
    offlineReading: 'Lecture seule : MapStudio ne répond pas. Voici ce que cet appareil a gardé.',
    conflict: 'Non enregistré : modifiée ailleurs',
    rejected: 'Non enregistré : refusé par MapStudio',
    locked: 'Lecture seule : ouverte dans un autre onglet',
    outdated: 'Lecture seule : MapStudio doit être rechargé',
    backOnline: 'MapStudio répond de nouveau, tout est enregistré.',
    recovered: (count: number) =>
      `${changes(count)} de votre dernière visite, ${count > 1 ? 'gardées' : 'gardée'} sur cet appareil : votre travail est repris.`,
    copied: 'Votre version est gardée. Vous travaillez maintenant dans la copie.',
    close: 'Fermer',
    cancel: 'Annuler',
    retry: 'Réessayer',
    reload: 'Recharger la page',
    takeOver: 'Reprendre ici',
    takeOverWithout: 'Reprendre ici sans elles',
    choose: 'Choisir la version à garder',
    copy: 'Garder ma version dans une copie',
    revert: 'Reprendre la version enregistrée',
    copying: 'Copie en cours…',
    dropDraft: 'Supprimer ces anciennes modifications',
    home: 'Revenir à la bibliothèque',
    conflictText: 'Cette infographie a été modifiée ailleurs : vos dernières modifications ne partent plus.',
    rejectedText: 'Le service refuse vos dernières modifications.',
    rejectedEmpty:
      'Le service n’ouvre plus cette infographie, peut-être supprimée. Voici ce que cet appareil a gardé.',
    kept: 'Elles sont conservées sur cet appareil.',
    notKept: 'Cet appareil n’a pas pu les conserver : ne fermez pas cette page.',
    lockedText: 'Ouverte dans un autre onglet ou sur un autre appareil.',
    lockedUnwritten: 'Vos dernières modifications dans cet onglet ne sont écrites nulle part.',
    outdatedText:
      'Cette infographie a été enregistrée par une version plus récente de MapStudio. Rechargez la page pour la modifier.',
    warnings: {
      storage:
        'Cet appareil ne peut rien conserver : votre travail n’est à l’abri qu’une fois « Enregistré » par MapStudio.',
      layout:
        'Les coupures de lignes n’ont pas pu être enregistrées : elles peuvent changer à la réouverture.',
      draft:
        'Cet appareil garde d’anciennes modifications, devenues illisibles. Tant qu’elles y sont, il ne peut pas conserver les nouvelles.',
    },
    failures: {
      gone: 'Cette infographie n’existe pas, ou plus.',
      recent: 'Cette infographie demande une version plus récente de MapStudio. Rechargez la page.',
      session: 'L’infographie n’a pas pu être ouverte : votre session a expiré.',
      silent: 'L’infographie n’a pas pu être ouverte : MapStudio ne répond pas.',
    },
    chooseTitle: 'Quelle version garder ?',
    copyMeans: 'La copie contient tout ce que vous voyez. La version enregistrée ne change pas.',
    revertMeans: (count: number) =>
      count > 1
        ? `Reprendre la version enregistrée abandonne vos ${count} dernières modifications.`
        : 'Reprendre la version enregistrée abandonne votre dernière modification.',
    takeOverTitle: 'Garder vos dernières modifications ?',
    takeOverText: (count: number) =>
      count > 1
        ? `${count} modifications de cet onglet ne sont écrites nulle part. Reprendre ici les abandonne, sauf dans une copie.`
        : 'Une modification de cet onglet n’est écrite nulle part. Reprendre ici l’abandonne, sauf dans une copie.',
    notCopied: 'La copie n’a pas été créée : MapStudio a refusé la demande. Rien n’est perdu.',
    perhapsCopied:
      'MapStudio n’a pas confirmé la copie : elle existe peut-être déjà. Regardez dans la bibliothèque avant de recommencer. Votre version reste ici.',
    signOutAnyway:
      'Des modifications ne sont enregistrées nulle part et seront perdues. Se déconnecter quand même ?',
  },
  textEditor: {
    region: 'Édition du texte',
    text: 'Texte',
    tools: 'Mise en forme du texte',
    bold: 'Gras',
    italic: 'Italique',
    superscript: 'Exposant',
    subscript: 'Indice',
    heading: 'Intertitre',
    bullets: 'Liste à puces',
    align: {
      left: 'Aligner à gauche',
      center: 'Centrer',
      right: 'Aligner à droite',
      justify: 'Justifier',
    },
    refused: 'La modification n’a pas pu être enregistrée. Le texte précédent est rétabli.',
    cut: 'Le texte collé était trop long : la fin n’a pas été collée.',
    plain: 'Le texte collé avait trop de changements de mise en forme : une partie a été collée sans elle.',
    tooLarge: 'Le contenu copié est trop volumineux pour être collé.',
    notPasted: 'Le contenu copié n’a pas pu être collé.',
    limit: 'Limite atteinte : 100 paragraphes, et 200 changements de mise en forme par paragraphe.',
  },
  editor: {
    title: 'Éditeur',
    page: 'Page',
    blocks: 'Blocs de la page',
    types,
    notShown: 'La page n’a pas pu être affichée. Rechargez l’application.',
    failed: 'La page n’a pas pu être mise à jour. Vos modifications sont conservées.',
    tools: 'Outils de la page',
    undo: 'Annuler',
    redo: 'Rétablir',
    zoom: {
      out: 'Réduire',
      in: 'Agrandir',
      actual: 'Taille réelle',
      fit: 'Ajuster à la fenêtre',
    },
    // Labels of the history, shown as « Annuler : déplacer un bloc ».
    actions: { move: 'déplacer un bloc', resize: 'redimensionner un bloc', remove: 'supprimer un bloc' },
    announce: {
      block: (name: string) => `Bloc ${name}`,
      slot: (name: string, slot: SlotId, rank: number, count: number) =>
        `Bloc ${name}, emplacement ${slots[slot]}, ${rank} sur ${count}`,
      free: (name: string, x: string, y: string) =>
        `Bloc ${name}, à ${x} mm du bord gauche et ${y} mm du haut`,
      size: (name: string, span: { cols: number; rows: number }) => `Bloc ${name}, ${size(span)}`,
      removed: (name: string) => `Bloc ${name} supprimé`,
      deselected: 'Aucun bloc sélectionné',
      nothingToUndo: 'Rien à annuler',
      nothingToRedo: 'Rien à rétablir',
      undone: (label: string) => `Annulé : ${label}`,
      redone: (label: string) => `Rétabli : ${label}`,
      readOnly: 'Lecture seule : la page ne peut pas être modifiée',
    },
    reduced: (
      name: string,
      wanted: { cols: number; rows: number },
      obtained: { cols: number; rows: number },
    ) => `Bloc ${name} : place insuffisante, ${size(obtained)} au lieu de ${size(wanted)}.`,
    unplaced: (name: string, slot: SlotId) =>
      `Bloc ${name} : aucune place dans l’emplacement ${slots[slot]}, il n’est pas affiché.`,
    tooLong: (name: string) => `Bloc ${name} : le texte est trop long pour son cadre.`,
    others: (count: number) => `Et ${count} autre${count > 1 ? 's' : ''}.`,
  },
  callback: { title: 'Connexion en cours' },
  session: {
    title: 'Connexion',
    signIn: 'Se connecter',
    retry: 'Réessayer',
    unavailable: 'MapStudio ne répond pas. Réessayez dans un instant.',
    signedOut:
      'Vous êtes déconnecté de MapStudio. La session du Portal peut rester ouverte : sur un poste partagé, fermez aussi le navigateur.',
    failures: {
      'session-lost': 'Votre session a expiré.',
      unavailable: 'Le Portal ne répond pas. Réessayez dans un instant.',
      refused: 'Le Portal a refusé la connexion.',
      'state-mismatch': 'Cette demande de connexion n’est plus valable. Recommencez.',
    },
  },
  data: {
    unknownIndicator: 'Cet indicateur n’est plus disponible.',
    errors: {
      aborted: 'La lecture des données a été interrompue.',
      unreachable: 'Le serveur de données ne répond pas.',
      timeout: 'Le serveur de données met trop de temps à répondre.',
      token: 'Votre session ne permet plus de lire ces données.',
      denied: 'Vous n’avez pas accès à ces données.',
      query: 'Le serveur de données a refusé la demande.',
      unexpected: 'La réponse du serveur de données est inattendue.',
      changed: 'Les données ont changé pendant la lecture.',
      refused: 'Cette demande ne peut pas être calculée.',
    },
    refusals: {
      'unknown-field': 'Un champ de cet indicateur n’existe pas dans la couche.',
      'unknown-dimension': 'Ce regroupement n’existe pas pour cet indicateur.',
      'unknown-zoning': 'Cet indicateur ne peut pas être limité à cette entité.',
      'no-date-field': 'Cet indicateur n’a pas de date : ni évolution, ni comparaison.',
      'period-not-started': 'Cette période n’a pas encore commencé.',
      'unknown-time-zone': 'Le fuseau horaire de la couche n’est pas reconnu.',
      'no-pagination': 'La couche ne peut pas donner toutes ses données.',
      'too-many-queries': 'Cette demande est trop détaillée. Choisissez une période plus courte.',
      'too-many-rows': 'Cette demande porte sur trop de données. Choisissez une période plus courte.',
      'others-not-computable': 'Le groupe « Autres » ne peut pas être calculé. Augmentez la limite.',
    },
  },
  sources: {
    start: (count: number) => (count > 1 ? 'Sources : ' : 'Source : '),
    updated: (label: string, day: string) => `${label} (données du ${day})`,
    queried: (label: string, day: string) => `${label} (données interrogées le ${day})`,
  },
  notFound: { title: 'Page introuvable', home: 'Revenir à la bibliothèque' },
} as const;
