import {
  type Angle,
  type BlockType,
  type ChartKind,
  type ChartProblem,
  type FormatId,
  PROBLEMS,
  type SkinBase,
  type SlotId,
} from '@mapstudio/core';

const GUARDED = 'Ces données protègent les petits effectifs :';
export const slots: Record<SlotId, string> = {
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
  qr: 'QR code',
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
export const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const size = ({ cols, rows }: { cols: number; rows: number }) =>
  `${cols} colonne${cols > 1 ? 's' : ''} sur ${rows} rangée${rows > 1 ? 's' : ''}`;

// Every text of the interface.
export const texts = {
  loading: 'Chargement…',
  formats,
  about: 'À propos',
  help: {
    open: 'Aide',
    tour: 'Découvrir en une minute',
    notLoaded: 'L’aide n’a pas pu être chargée. Rechargez la page, puis réessayez.',
  },
  save: {
    at: (time: string) => `à ${time}`,
    on: (day: string, time: string) => `le ${day} à ${time}`,
    opening: 'Ouverture…',
    notOpened: 'Non ouverte',
    saved: (at: string) => `Enregistré ${at}`,
    saving: 'Enregistrement…',
    local: 'Enregistré sur cet appareil',
    // After a colon, or at the beginning of a sentence.
    causes: {
      silent: 'MapStudio ne répond pas',
      session: 'votre session a expiré',
      quota: 'MapStudio reçoit trop de demandes',
      recent: 'MapStudio doit être rechargé',
      refused: 'MapStudio a refusé la demande',
      locked: 'cette page est ouverte ailleurs',
    },
    offline: (cause: string) => `Enregistré sur cet appareil. ${sentence(cause)}, nouvel essai automatique.`,
    sessionLost: 'Enregistré sur cet appareil. Votre session a expiré.',
    offlineUnwritten: (cause: string) => `Non enregistré. ${sentence(cause)} : gardez cette page ouverte.`,
    offlineReading: (cause: string) => `Lecture seule : ${cause}. Voici ce que cet appareil a gardé.`,
    deleted: 'Non enregistré : supprimée ailleurs',
    conflict: 'Non enregistré : modifiée ailleurs',
    rejected: 'Non enregistré : refusé par MapStudio',
    locked: 'Lecture seule : ouverte dans un autre onglet',
    lockedPending: (count: number) =>
      `Lecture seule : ouverte ailleurs, ${changes(count).toLowerCase()} pas encore ${count > 1 ? 'enregistrées' : 'enregistrée'}`,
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
    deletedText: 'Cette infographie a été supprimée ailleurs : vos dernières modifications ne partent plus.',
    deletedEmpty: 'Cette infographie a été supprimée ailleurs. Voici ce que cet appareil a gardé.',
    // What was done here had been undone.
    conflictEmpty:
      'Cette infographie a été modifiée ailleurs depuis votre dernière visite. Voici ce que cet appareil a gardé.',
    rejectedText: 'Le service refuse vos dernières modifications.',
    styleRefusedText:
      'Une carte montre une couche d’une façon que son gestionnaire ne permet pas, ou une couche que MapStudio n’a pas pu vérifier. Changez son style ou ses étiquettes, ou retirez-la, pour enregistrer vos dernières modifications.',
    rejectedEmpty:
      'Le service n’ouvre plus cette infographie, peut-être supprimée. Voici ce que cet appareil a gardé.',
    kept: 'Elles sont conservées sur cet appareil.',
    notKept: 'Cet appareil n’a pas pu les conserver : ne fermez pas cette page.',
    lockedText: 'Ouverte dans un autre onglet ou sur un autre appareil.',
    // Another tab of this device may have sent them since.
    lockedKept: (count: number) =>
      count > 1
        ? `Vos ${count} dernières modifications n’étaient pas encore enregistrées par MapStudio : elles sont gardées sur cet appareil. Reprenez ici pour les retrouver.`
        : 'Votre dernière modification n’était pas encore enregistrée par MapStudio : elle est gardée sur cet appareil. Reprenez ici pour la retrouver.',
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
      unreadable:
        'MapStudio ne sait plus lire cette infographie. Elle est conservée : signalez-la à la personne qui gère MapStudio.',
      other: (cause: string) => `L’infographie n’a pas pu être ouverte : ${cause}.`,
    },
    chooseTitle: 'Quelle version garder ?',
    keepTitle: 'Garder votre version ?',
    keep: 'Garder ma version',
    notLoaded: 'Les choix possibles n’ont pas pu être chargés. Vérifiez votre connexion, puis réessayez.',
    copyMeans:
      'La copie contient tout ce que vous voyez, sauf une carte que MapStudio refuse. La version enregistrée ne change pas.',
    styleRefused:
      'Une carte est refusée : une de ses couches est montrée d’une façon que son gestionnaire ne permet pas, ou MapStudio n’a pas pu la vérifier. Annulez pour changer son style ou ses étiquettes, ou retirer la couche : l’enregistrement reprendra. Si la carte est trop grande, retirez-en des couches dans le Portal. Vous pouvez aussi reprendre la version enregistrée.',
    onlyCopy:
      'Cette infographie a été supprimée ailleurs : votre version est la seule qui reste. La copie contient tout ce que vous voyez, sauf une carte que MapStudio refuse.',
    reading: 'Lecture de la version enregistrée…',
    notReverted: (cause: string) =>
      `La version enregistrée n’a pas pu être lue : ${cause}. Votre version reste ici.`,
    revertMeans: (count: number) =>
      count > 1
        ? `Reprendre la version enregistrée abandonne vos ${count} dernières modifications.`
        : 'Reprendre la version enregistrée abandonne votre dernière modification.',
    takeOverTitle: 'Garder vos dernières modifications ?',
    takeOverText: (count: number) =>
      count > 1
        ? `${count} modifications de cet onglet ne sont écrites nulle part. Reprendre ici les abandonne, sauf dans une copie.`
        : 'Une modification de cet onglet n’est écrite nulle part. Reprendre ici l’abandonne, sauf dans une copie.',
    notCopied: (cause: string) => `La copie n’a pas été créée : ${cause}. Rien n’est perdu.`,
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
    notLoaded:
      'L’éditeur de texte n’a pas pu être chargé. Double-cliquez de nouveau sur le texte pour réessayer.',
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
    assistant: 'Assistant',
    warnings: (count: number) =>
      count > 1 ? `${count} avertissements sur la page` : '1 avertissement sur la page',
    assistantNotLoaded: 'L’assistant n’a pas pu être chargé.',
    menu: 'Actions',
    menuNotLoaded: 'Le menu n’a pas pu être chargé. Vérifiez votre connexion, puis réessayez.',
    undo: 'Annuler',
    redo: 'Rétablir',
    zoom: {
      out: 'Réduire',
      in: 'Agrandir',
      actual: 'Taille réelle',
      fit: 'Ajuster à la fenêtre',
    },
    commands: {
      title: 'Commandes de la page',
      type: 'Cherchez une commande',
      typeOrAsk: 'Cherchez une commande, ou demandez à l’assistant',
      list: 'Commandes trouvées',
      none: 'Aucune commande ne correspond.',
      remove: 'Supprimer le bloc',
      deselect: 'Désélectionner le bloc',
    },
    // Labels of the history, shown as « Annuler : déplacer un bloc ».
    actions: {
      move: 'déplacer un bloc',
      resize: 'redimensionner un bloc',
      remove: 'supprimer un bloc',
      insert: 'insérer un bloc',
      edit: 'modifier un bloc',
      sources: 'ajouter les sources',
    },
    announce: {
      block: (name: string) => `Bloc ${name}`,
      slot: (name: string, slot: SlotId, rank: number, count: number) =>
        `Bloc ${name}, emplacement ${slots[slot]}, ${rank} sur ${count}`,
      free: (name: string, x: string, y: string) =>
        `Bloc ${name}, à ${x} mm du bord gauche et ${y} mm du haut`,
      size: (name: string, span: { cols: number; rows: number }) => `Bloc ${name}, ${size(span)}`,
      inGroup: 'Dans un groupe',
      movedAlone:
        'Ce bloc fait partie d’un groupe : seul lui a bougé. Le mode avancé bouge le groupe entier.',
      removed: (name: string) => `Bloc ${name} supprimé`,
      inserted: (name: string) => `Bloc ${name} inséré`,
      deselected: 'Aucun bloc sélectionné',
      nothingToUndo: 'Rien à annuler',
      nothingToRedo: 'Rien à rétablir',
      undone: (label: string) => `Annulé : ${label}`,
      redone: (label: string) => `Rétabli : ${label}`,
      readOnly: 'Lecture seule : la page ne peut pas être modifiée',
      held: 'Une proposition est affichée : appliquez-la ou fermez-la pour modifier la page',
    },
    reduced: (
      name: string,
      wanted: { cols: number; rows: number },
      obtained: { cols: number; rows: number },
    ) => `Bloc ${name} : place insuffisante, ${size(obtained)} au lieu de ${size(wanted)}.`,
    unplaced: (name: string, slot: SlotId) =>
      `Bloc ${name} : aucune place dans l’emplacement ${slots[slot]}, il n’est pas affiché.`,
    tooLong: (name: string) => `Bloc ${name} : le texte est trop long pour son cadre.`,
    crowded: 'La page est chargée pour ce gabarit. Choisissez une densité plus forte, ou retirez un bloc.',
    problem: (name: string, problem: string) => `Bloc ${name} : ${problem}`,
    missingGlyphs: (glyphs: string) =>
      `aucune police de la page ne contient ${[...glyphs].map((glyph) => `« ${glyph} »`).join(', ')}.`,
    missingAlt: 'il manque un texte alternatif.',
    missingSources: 'Des données de la page sont affichées sans leur source.',
    others: (count: number) => `Et ${count} autre${count > 1 ? 's' : ''}.`,
  },
  blocks: {
    insert: 'Insérer',
    kpi: 'Chiffre clé',
    chart: 'Graphique',
    map: 'Carte',
    table: 'Tableau',
    title: 'Titre',
    subtitle: 'Sous-titre',
    body: 'Texte',
    takeaways: 'À retenir',
    overline: 'Sur-titre',
    standfirst: 'Chapô',
    quote: 'Citation',
    note: 'Note de méthode',
    summary: 'Sommaire',
    method: 'Notes de méthode',
    pictogram: 'Pictogramme',
    image: 'Image',
    shape: 'Forme',
    qr: 'QR code',
    families: {
      data: 'Chiffres et graphiques',
      written: 'Textes',
      pictures: 'Images et pictogrammes',
      shapes: 'Formes',
      codes: 'QR code',
      pages: 'Pages',
    },
    describe: 'Décrire l’image',
    empty: 'La page est vide. Commencez par insérer un bloc.',
    unfiltered: 'Ce bloc n’a plus de filtre : son nouvel indicateur ne peut pas le suivre.',
    noIndicator: 'Aucun indicateur n’est configuré : ni chiffre clé ni graphique ne peuvent être insérés.',
    write: 'Pour modifier ce texte, double-cliquez dessus ou appuyez sur Entrée.',
    lost: (count: number) =>
      count > 1
        ? `${count} blocs n’ont pas de place sur cette page`
        : 'Un bloc n’a pas de place sur cette page',
    lostHint: 'Ils sont gardés. Déplacez-les, retirez-les, ou choisissez un format plus grand.',
    place: 'Placer ailleurs',
    placeOne: (name: string) => `Placer ailleurs le bloc ${name}`,
    remove: 'Supprimer',
    removeOne: (name: string) => `Supprimer le bloc ${name}`,
    automatic: 'Les sources s’écrivent automatiquement à partir des données.',
    nothingToSay: 'Rien de marquant à signaler. Vous pouvez écrire ce texte vous-même.',
    noFacts: 'Des données n’ont pas pu être lues. Vous pouvez écrire ce texte vous-même.',
    toAutomatic: 'Revenir au texte automatique',
    side: 'Réglages',
    advanced: 'Avancé',
    many: (count: number) => `${count} blocs sélectionnés`,
    sources: 'Sources',
    addSources: 'Ajouter les sources',
    retry: 'Réessayer',
    mapsNotLoaded: 'Les cartes n’ont pas pu être chargées. Vérifiez votre connexion, puis réessayez.',
    fullOfMaps: 'Quatre cartes au plus par page. Supprimez-en une pour en insérer une autre.',
    notLoaded: 'Les réglages n’ont pas pu être chargés.',
    objectsNotLoaded: 'ce bloc n’a pas pu être dessiné.',
    iconNotLoaded: 'le pictogramme de ce graphique n’a pas pu être chargé.',
    formsNotLoaded: 'Certaines formes n’ont pas pu être chargées.',
    reloadForms: 'Recharger les formes',
    notInserted:
      'Le bloc n’a pas pu être inséré : l’infographie est trop lourde. Supprimez un bloc ou raccourcissez un texte, puis réessayez.',
    updating: (alt: string) => `Mise à jour en cours. Dernière valeur : ${alt}`,
    by: (name: string, group: string) => `${name} par ${group}`,
    units: { year: 'année', quarter: 'trimestre', month: 'mois' },
    mentions: {
      typed: (day: string) => `Donnée saisie, ${day}`,
      provisional: 'Données provisoires',
      against: (name: string, value: string) => `${name} : ${value}`,
    },
    fields: {
      indicator: 'Indicateur',
      others: ['Deuxième indicateur', 'Troisième indicateur'],
      noOther: 'Aucun',
      othersDrawnBy:
        'Dessiné par «\u00a0Haltères\u00a0», «\u00a0Nuage de points\u00a0», «\u00a0Bulles\u00a0» et les tableaux.',
      newer: 'Une version plus récente existe.',
      update: 'Mettre à jour',
      reference: 'Comparer à une référence',
      noReference: 'Aucune',
      goneReference: 'Référence supprimée',
      needsEntity: 'Choisissez un territoire : la référence est plus large que lui.',
      drawnBy:
        'Dessinée par les formes «\u00a0Barres avec référence\u00a0» et «\u00a0Barres avec objectif\u00a0».',
      gone: 'Indicateur supprimé',
      own: (name: string) => `Statistique propre : ${name}`,
      unread: 'Indicateur non lu',
      numbered: (name: string, version: number) => `${name} (version ${version})`,
      older: (name: string, version: number) => `${name} (version ${version}, ancienne)`,
      retired: (name: string, version: number) => `${name} (version ${version}, indicateur retiré)`,
      kind: 'Forme',
      groupBy: 'Regroupement',
      goneGroup: 'Dimension supprimée',
      noGroup: 'Aucun, le total seul',
      limit: 'Nombre de groupes, « Autres » compris',
      compare: 'Comparaison',
      period: 'Période',
      year: 'Année',
      months: 'Nombre de mois',
      from: 'Premier jour',
      to: 'Dernier jour',
      label: 'Libellé',
      title: 'Titre',
      alt: 'Texte alternatif',
      automatic: (text: string) => `Automatique si vide : ${text}`,
      restore: 'Rétablir le texte automatique',
    },
    kinds: {
      bar: 'Barres',
      'grouped-bar': 'Barres groupées',
      'stacked-bar-100': 'Barre empilée à 100\u00a0%',
      line: 'Courbe',
      area: 'Aires',
      donut: 'Anneau',
      histogram: 'Histogramme',
      lollipop: 'Sucettes',
      dumbbell: 'Haltères',
      ranking: 'Classement',
      'reference-bar': 'Barres avec référence',
      bullet: 'Barres avec objectif',
      'stacked-area': 'Aires empilées',
      slope: 'Pentes',
      timeline: 'Frise',
      waffle: 'Gaufre',
      pictograms: 'Pictogrammes',
      'box-plot': 'Boîtes à moustaches',
      pyramid: 'Pyramide',
      scatter: 'Nuage de points',
      bubble: 'Bulles',
      heatmap: 'Carte de chaleur',
      'schematic-map': 'Carte schématique',
      'locator-map': 'Carte de situation',
    } satisfies Record<ChartKind, string>,
    compare: {
      none: 'Aucune',
      'previous-period': 'Période précédente',
      'previous-year': 'Même période, un an avant',
    },
    periods: {
      page: 'Celle de la page',
      month: 'Dernier mois complet',
      quarter: 'Dernier trimestre complet',
      year: 'Dernière année complète',
      'last-months': 'Derniers mois',
      'one-year': 'Une année',
      between: 'Entre deux jours',
    },
    problems: {
      'no-data': 'aucune donnée pour cette période',
      'all-masked': 'des valeurs sont protégées',
      'too-many-slices': 'trop de parts, réduisez le nombre de groupes',
      'no-comparison': 'il faut une comparaison',
      'not-additive': 'ces valeurs ne s’additionnent pas',
      'negative-values': 'une valeur est négative',
      'not-ordered': 'ces groupes ne se suivent pas dans un ordre',
      ...PROBLEMS,
    } satisfies Record<ChartProblem, string>,
    /** The annotations of a chart. */
    marks: {
      mean: 'Moyenne',
      value: 'Ligne',
      band: 'Zone',
      previous: 'Période précédente',
      event: 'Événement',
      callout: 'Commentaire',
    },
    cutName: 'son nom est coupé. Raccourcissez-le, ou agrandissez le bloc.',
    outsideAxis: (count: number) =>
      `${count > 1 ? `${count} valeurs sont` : '1 valeur est'} hors de l’axe. Changez ses bornes dans les réglages avancés du bloc.`,
    axisIgnored:
      'cette forme ne suit pas les réglages choisis pour l’axe. Changez de forme, ou rétablissez l’onglet « Graphique » des réglages avancés.',
    hiddenMarks: (names: readonly string[], fix: 'room' | 'panels' | 'form') =>
      `${names.length > 1 ? 'des repères ne sont pas affichés' : 'un repère n’est pas affiché'} (${names.join(', ')}). ${
        {
          room: 'Agrandissez le bloc, ou raccourcissez le texte du repère.',
          panels: 'Décochez « Un petit graphique par série » dans les réglages du bloc.',
          form: 'Changez de forme, ou corrigez le repère dans les réglages du bloc.',
        }[fix]
      }`,
    errors: {
      number: (min: number, max: number) => `Un nombre entier de ${min} à ${max}.`,
      tooLong: (max: number) => `${max} caractères au plus.`,
      unreadable: 'Ce texte contient un caractère qui ne peut pas être enregistré.',
      day: 'Un jour de 1900 à 2200.',
      order: 'Le dernier jour doit suivre le premier.',
    },
  },
  entities: {
    field: 'Territoire',
    asPage: 'Comme la page',
    none: 'Aucun, toute l’étendue',
    own: 'Un territoire choisi',
    // The label of the history.
    changed: 'Territoire de la page',
    zoning: 'Découpage',
    noZoning: 'Aucun',
    unknownZoning: 'Découpage supprimé',
    goneZoning: 'Ce découpage n’est plus disponible.',
    goneEntity: (code: string) => `Le territoire « ${code} » n’est plus dans cette liste.`,
    empty: 'Ce découpage ne contient aucun territoire.',
    withoutCode: (count: number) =>
      count === 1
        ? '1 zone sans code n’est pas affichée.'
        : `${count} zones sans code ne sont pas affichées.`,
    list: {
      none: 'Aucun territoire ne correspond.',
      more: (shown: number, count: number) =>
        `${shown} territoires affichés sur ${count}. Écrivez quelques lettres pour trouver le vôtre.`,
    },
    unread: 'La liste des territoires n’a pas pu être lue.',
    notLoaded: 'Le choix du territoire n’a pas pu être chargé.',
  },
  page: {
    // Of several, one without a title.
    numbered: (page: number) => `Page ${page}`,
    title: 'Réglages généraux',
    wideGroup: 'Un groupe est plus grand que la page : ses blocs ont été ramenés au bord un par un',
    template: 'Gabarit',
    templates: {
      overview: 'Tout un thème en une page',
      change: 'Une tendance, sur une grande courbe',
      comparison: 'Un territoire face aux autres',
      portrait: 'Un territoire et ses chiffres',
      figure: 'Un seul message fort',
      ranking: 'Du premier au dernier',
      place: 'Une grande carte, deux chiffres',
      reference: 'Un document complet',
    } satisfies Record<Angle, string>,
    dossier: 'Trois pages : l’essentiel, le détail, puis les valeurs',
    grid: 'La mise en page de départ',
    templateHint: 'Changer de gabarit garde tous vos blocs et les replace. « Annuler » revient en arrière.',
    goneTemplate:
      'Le gabarit de cette infographie n’est plus disponible. Voici ses blocs dans la grille simple.',
    format: 'Format',
    density: 'Densité',
    densities: { auto: 'Automatique', airy: 'Aérée', standard: 'Standard', dense: 'Dense' },
    // The label of the history.
    set: (what: string, name: string) => `${what} : ${name}`,
    skin: 'Habillage',
    // By the look they start from.
    skins: {
      editorial: 'Titres à empattements, une couleur et des gris',
      institutional: 'Bandeaux pleins, plusieurs couleurs',
      sober: 'Titres fins, une couleur sur fond pâle',
    } satisfies Record<SkinBase, string>,
    olderSkin: 'Une version plus récente existe.',
    importedSkin: 'Importé, visible dans votre liste seulement',
    importSkin: 'Importer un thème…',
    // The label of the history.
    chosen: (skin: string) => `Habillage : ${skin}`,
    firstSkin:
      'Cette infographie garde son habillage d’origine. En choisir un autre change toute la page, sans toucher aux textes ni aux données.',
    unreadSkin:
      'L’habillage de cette infographie n’a pas pu être lu : MapStudio ne répond pas. Il réessaie tout seul. En attendant, la page ne peut être ni affichée ni exportée.',
    lostSkin:
      'Votre session a expiré : l’habillage de cette infographie n’a pas pu être lu. En attendant, la page ne peut être ni affichée ni exportée.',
    refusedSkin:
      'MapStudio a refusé de lire l’habillage de cette infographie. En attendant, la page ne peut être ni affichée ni exportée.',
    retry: 'Réessayer',
    goneSkin: 'L’habillage de cette infographie n’est plus disponible. Voici l’habillage Éditorial.',
    notLoaded: 'Les réglages de la page n’ont pas pu être chargés.',
  },
  callback: { title: 'Connexion en cours' },
  session: {
    title: 'Connexion',
    signIn: 'Se connecter',
    retry: 'Réessayer',
    unavailable: 'MapStudio ne répond pas. Réessayez dans un instant.',
    signedOut:
      'Vous êtes déconnecté de MapStudio. La session du Portal peut rester ouverte : sur un poste partagé, fermez aussi le navigateur.',
    signOut: 'Se déconnecter',
    lost: 'Votre session a expiré.',
    kept: 'Votre travail est conservé.',
    notKept: 'Vos dernières modifications ne sont enregistrées nulle part : gardez cette page ouverte.',
    signInAgain: 'Se reconnecter',
    leaving: 'Déconnexion…',
    failures: {
      'session-lost': 'Votre session a expiré.',
      unavailable: 'Le Portal ne répond pas. Réessayez dans un instant.',
      refused: 'Le Portal a refusé la connexion.',
      'state-mismatch': 'Cette demande de connexion n’est plus valable. Recommencez.',
    },
  },
  data: {
    unknownIndicator: 'Cet indicateur n’est plus disponible.',
    someRefused:
      'Une partie des données vous est fermée : l’infographie montre le reste, avec vos propres droits.',
    raisedThreshold: 'Le seuil de diffusion a été relevé : certaines valeurs ne sont plus montrées.',
    unread: 'MapStudio n’a pas pu lire la définition de cet indicateur.',
    // Then the cause, a whole sentence.
    noReference: (cause: string) => `La référence n’a pas pu être calculée. ${cause}`,
    noOther: (name: string | undefined, cause: string) =>
      `${name ? `L’indicateur « ${name} »` : 'Un indicateur associé'} n’est pas affiché. ${cause}`,
    noShapes: (cause: string) => `Les contours de la carte n’ont pas pu être lus. ${cause}`,
    noContours: 'Ce découpage n’a pas de contours : il ne peut pas être dessiné sur une carte.',
    askContours:
      'Ce découpage n’a pas de contours. Choisissez un autre regroupement, ou demandez ces contours à la personne qui gère MapStudio.',
    tooManyMaps:
      'Il y a trop de zones pour un petit graphique par série. Décochez cette case, ou choisissez un regroupement en zones moins nombreuses.',
    notZones: 'Une carte se dessine à partir de zones : choisissez un regroupement par territoire.',
    errors: {
      aborted: 'La lecture des données a été interrompue.',
      unreachable: 'Le serveur de données ne répond pas.',
      timeout: 'Le serveur de données met trop de temps à répondre.',
      token: 'Votre session ne permet plus de lire ces données.',
      denied: 'Vous n’avez pas accès à cette source.',
      'sign-in-needed':
        'Le serveur de ces données demande une connexion, et MapStudio ne lui envoie pas la vôtre. Demandez à la personne qui gère MapStudio de vérifier ses réglages.',
      query: 'Le serveur de données a refusé la demande.',
      unexpected: 'La réponse du serveur de données est inattendue.',
      changed: 'Les données ont changé pendant la lecture.',
      refused: 'Cette demande ne peut pas être calculée.',
    },
    // After the refusal of another block of its layer.
    ownCause: (name: string) =>
      `C’est à cause de la statistique propre du bloc « ${name} » : redonnez-lui un indicateur du catalogue, et ce bloc reviendra.`,
    allPages: 'Toutes les pages du document comptent ensemble, comme une seule.',
    refusals: {
      'unknown-field': 'Un champ de cet indicateur n’existe pas dans la couche.',
      'unknown-dimension': 'Ce regroupement n’existe pas pour cet indicateur.',
      'unknown-zoning': 'Cet indicateur ne peut pas être limité à cette entité.',
      'unknown-entity': 'Ce territoire est introuvable : il a été supprimé, ou son code a changé.',
      'no-date-field': 'Cet indicateur n’a pas de date : ni évolution, ni comparaison.',
      'period-not-started': 'Cette période n’a pas encore commencé.',
      'unknown-time-zone': 'Le fuseau horaire de la couche n’est pas reconnu.',
      'no-pagination': 'La couche ne peut pas donner toutes ses données.',
      'too-many-queries': 'Cette demande est trop détaillée. Choisissez une période plus courte.',
      'too-many-rows': 'Cette demande porte sur trop de données. Choisissez une période plus courte.',
      'too-many-entities':
        'La liste des territoires est trop longue pour être lue. Choisissez un autre découpage.',
      'too-detailed':
        'Ce découpage est trop détaillé pour une carte schématique. Choisissez un regroupement en zones moins nombreuses.',
      'entities-denied': 'Vous n’avez pas accès à la liste des territoires.',
      'others-not-computable': 'Le groupe « Autres » ne peut pas être calculé. Augmentez la limite.',
      'split-not-computable': 'Ce croisement ne peut pas être calculé. Choisissez une autre répartition.',
      'spread-not-computable': 'La dispersion ne peut pas être calculée ici. Retirez-la de la demande.',
      'not-normalisable':
        'Cette valeur ne peut pas être rapportée à ce dénominateur. Choisissez une entité, ou un regroupement par entité.',
      'filter-not-computable':
        'Le filtre emploie un critère qu’un des indicateurs de ce bloc n’a pas, ou n’a plus. Changez le filtre, ou retirez cet indicateur.',
      'filter-wrong-value': 'le filtre a une valeur que ce critère ne peut pas avoir. Changez le filtre.',
      'filter-too-long': 'Le filtre a trop de valeurs. Retirez-en.',
      // Of a source with a threshold: what to take away.
      'protected-period': `${GUARDED} une seule période pour toute la page. Donnez à ce bloc la période de la page.`,
      'protected-entity': `${GUARDED} un seul territoire pour toute la page. Donnez à ce bloc celui de la page.`,
      'protected-split': `${GUARDED} pas de second regroupement. Retirez celui de ce bloc.`,
      'protected-reference': `${GUARDED} pas de référence. Retirez celle de ce bloc.`,
      'protected-grouping': `${GUARDED} un seul regroupement pour toute la page. Prenez ici celui du premier bloc, ou retirez l’un des deux.`,
      'protected-list': `${GUARDED} seulement les regroupements dont la liste est connue d’avance. Choisissez-en un autre, ou demandez cette liste à la personne qui gère MapStudio.`,
      'protected-measure': `${GUARDED} ni valeurs différentes, ni minimum, ni maximum, ni écart type (échantillon). Retirez cet indicateur de la page.`,
      'protected-conditions': `${GUARDED} trop d’indicateurs différents sur la page. Retirez celui-ci, ou un autre.`,
      'protected-compare': `${GUARDED} une seule comparaison pour toute la page, entre deux périodes de même forme. Retirez celle de ce bloc.`,
      'protected-fields': `${GUARDED} une seule date et un seul découpage. Cet indicateur en a d’autres : retirez-le de la page.`,
      'protected-mixed': `${GUARDED} pas de groupes d’une autre source dans le même bloc. Retirez l’un des indicateurs de ce bloc.`,
      'protected-request': `${GUARDED} cette demande n’est pas prévue. Retirez ce bloc.`,
    },
  },
  sources: {
    updated: (label: string, day: string) => `Source : ${label} (données du ${day}).`,
    queried: (label: string, day: string) => `Source : ${label} (données interrogées le ${day}).`,
    typed: (label: string, day: string) => `Source : ${label} (donnée saisie, ${day}).`,
    // Not of all its rows.
    filtered: (name: string) => `Chiffres filtrés : ${name}`,
    // Not in the catalogue.
    own: (name: string) => `Statistique propre à cette infographie : ${name}`,
  },
  notFound: { title: 'Page introuvable', home: 'Revenir à la bibliothèque' },
} as const;

const every = {
  month: 'tous les mois',
  quarter: 'tous les trimestres',
  'half-year': 'tous les semestres',
  year: 'tous les ans',
} as const;

export const everyTexts = {
  /** The link of the library. Without any due: those whose period is fixed. */
  link: (due: number) => (due > 0 ? `${due} à actualiser` : 'Actualisations à régler'),
  every: 'Actualiser',
  everyOptions: { ...every, never: 'jamais' },
  everyChanged: (value: keyof typeof every | null) =>
    `Actualiser : ${value === null ? 'jamais' : every[value]}`,
} as const;

/** For a list to choose from. */
export const EVERY = Object.entries(everyTexts.everyOptions).map(([value, label]) => ({
  value: value as keyof typeof everyTexts.everyOptions,
  label,
}));
