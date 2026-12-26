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
    sources: 'Sources',
    addSources: 'Ajouter les sources',
    retry: 'Réessayer',
    mapsNotLoaded: 'Les cartes n’ont pas pu être chargées. Vérifiez votre connexion, puis réessayez.',
    fullOfMaps: 'Quatre cartes au plus par page. Supprimez-en une pour en insérer une autre.',
    notLoaded: 'Les réglages n’ont pas pu être chargés.',
    objectsNotLoaded: 'ce bloc n’a pas pu être dessiné.',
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
  export: {
    openBlock: 'Exporter ce bloc en SVG',
    blockTitle: 'Exporter un bloc',
    ofBlock: (name: string) => `Le bloc « ${name} » seul, en SVG, à sa taille et avec son texte.`,
    open: 'Exporter…',
    preview: 'Aperçu…',
    notLoaded: 'La fenêtre d’export n’a pas pu être chargée. Vérifiez votre connexion, puis réessayez.',
    title: 'Exporter la page',
    output: 'Fichier',
    outputs: {
      pdf: 'PDF, pour imprimer et partager',
      'pdf-accessible': 'PDF accessible et d’archive, pour les lecteurs d’écran',
      'pdf-printer': 'PDF pour un imprimeur, en quatre encres',
      png: 'PNG, une image',
      svg: 'SVG, un dessin vectoriel',
    },
    onPage: (page: number, problem: string) => `Page ${page}. ${sentence(problem)}`,
    onlyPage: (page: number) =>
      `Ce fichier contient seulement la page ${page}, celle qui est affichée. Pour toutes les pages, choisissez un PDF.`,
    accessible: 'Contrôlé automatiquement. Cela ne remplace pas un essai avec un lecteur d’écran.',
    printer: {
      note: 'Avec fond perdu et traits de coupe. Conversion contrôlée par l’application, à faire valider par l’imprimeur.',
      warnings: {
        'gradient-rasterized':
          'Un dégradé d’une carte est devenu une image : ses bords peuvent être moins nets une fois imprimés.',
        'transparency-shift':
          'Une carte ou une image a une transparence : ses couleurs peuvent un peu changer, et le noir placé dessous peut s’imprimer en plusieurs encres.',
        'hidden-content':
          'Une carte a des calques masqués ou du texte invisible. Ils sont dans le fichier : l’imprimeur peut les voir. Retirez-les de la carte avant d’envoyer le fichier, s’ils ne doivent pas sortir.',
      },
      mapRefused:
        'la carte ne peut pas être mise dans le fichier pour l’imprimeur. Si son cadre a changé de taille, ouvrez-la de nouveau, puis exportez. Sinon, simplifiez-la : retirez ses dégradés, surtout le long des lignes, puis ses transparences, ses tons directs ou des couches.',
      tooLong:
        'la carte dessine trop d’objets pour le fichier de l’imprimeur. Retirez-en des couches, ou montrez une zone plus petite. Sinon, choisissez « PDF, pour imprimer et partager ».',
      tooLongPage:
        'Une page dessine trop d’objets pour le fichier de l’imprimeur. Dans ses cartes, retirez des couches ou montrez une zone plus petite. Sinon, choisissez « PDF, pour imprimer et partager ».',
      failures: {
        'map-refused':
          'Les cartes de la page, ensemble, sont trop lourdes pour le fichier de l’imprimeur. Retirez leurs dégradés, surtout le long des lignes, ou retirez-en une, puis réessayez.',
        unavailable:
          'MapStudio n’a pas pu faire le fichier pour l’imprimeur. Réessayez dans un instant. Si cela recommence, prévenez la personne qui gère MapStudio, ou choisissez « PDF, pour imprimer et partager ».',
      },
    },
    start: 'Exporter',
    cancel: 'Annuler l’export',
    close: 'Fermer',
    running: 'Export en cours. Les changements faits à partir de maintenant ne seront pas dans le fichier.',
    elapsed: (seconds: number) => `Temps écoulé : ${seconds} s`,
    done: (file: string) => `Le téléchargement de « ${file} » a commencé.`,
    changed: 'La page a changé depuis : exportez-la de nouveau pour avoir ces changements.',
    cancelled: 'Export annulé.',
    refused: 'Export non lancé : corrigez d’abord ce qui est signalé.',
    raised:
      'Export non lancé : un seuil de diffusion vient d’être relevé, et la page est recalculée. Relisez-la, puis exportez de nouveau.',
    thresholdsUnread:
      'Export non lancé : MapStudio n’a pas pu relire les seuils de diffusion. Réessayez dans un instant.',
    unsaved:
      'Vos dernières modifications ne sont pas encore enregistrées par MapStudio. Elles le seront avant l’export.',
    saving: 'Enregistrement de vos dernières modifications, puis export…',
    notOpen:
      'Export non lancé : l’infographie n’est pas ouverte. Suivez ce que dit le haut de la page, puis exportez de nouveau.',
    notYetOpen:
      'Export non lancé : l’infographie n’est pas encore ouverte. MapStudio essaie de l’ouvrir : exportez dès qu’elle le sera.',
    lost: 'La fenêtre d’export s’est fermée, car l’infographie vient d’être rouverte. Si le fichier n’est pas arrivé, exportez de nouveau.',
    notSaved: (reason: string) =>
      `Export non lancé : vos dernières modifications ne sont pas enregistrées. ${reason}`,
    gone: 'Cette infographie a été supprimée ailleurs. Choisissez « Garder ma version » en haut de la page, puis exportez la copie.',
    choose: 'Choisissez d’abord la version à garder, en haut de la page, puis exportez de nouveau.',
    retry: (cause: string) => `${sentence(cause)}. Attendez un instant, puis exportez de nouveau.`,
    blocking: 'À corriger avant l’export',
    warnings: 'À savoir',
    select: 'Sélectionner',
    selectOne: (name: string) => `Sélectionner le bloc ${name}`,
    unknownBlock: 'sans nom',
    problems: {
      tooLong: 'le texte est trop long pour son cadre. Raccourcissez-le, ou agrandissez le bloc.',
      unplaced: 'il n’y a pas de place pour lui sur la page. Déplacez-le, ou réduisez les autres blocs.',
      missingGlyph: (problem: string) => `${problem} Remplacez ces caractères.`,
      chart: (problem: string) => `${problem}. Choisissez une autre forme ou un autre regroupement.`,
      notLoaded:
        'ce graphique n’a pas pu être chargé. Appuyez sur « Réessayer » dans les réglages, ou rechargez l’application.',
      noComparison:
        'il faut une comparaison. Ajoutez-la dans les données du bloc, ou choisissez une autre forme.',
      loading: 'ses données arrivent. Attendez un instant.',
      error: (problem: string, advice: string | undefined | false) =>
        `${problem} ${advice || 'Réessayez la lecture, ou retirez le bloc.'}`,
      lasting: 'Changez les réglages du bloc, ou retirez-le.',
      partial: (problem: string, isLasting = false) =>
        `${problem} ${isLasting ? 'Changez' : 'Réessayez, ou changez'} les réglages du bloc.`,
      unknownIndicator: 'Choisissez-en un autre, ou retirez le bloc.',
      unknownEntity: 'Choisissez un autre territoire, ou retirez le bloc.',
      token: 'Reconnectez-vous, puis exportez de nouveau.',
      denied: 'Demandez l’accès à la personne qui la gère, ou retirez le bloc.',
      missingSource: (source: string) =>
        `${source ? `la source « ${source} » n’est pas citée` : 'aucune source n’est citée'} sur la page. Ajoutez les sources.`,
      missingMap: 'la carte ne peut pas être exportée. Retirez le bloc pour l’instant.',
      heavyMap:
        'les cartes sont trop lourdes pour ce fichier, celle-ci surtout. Simplifiez-la ou retirez-la.',
      remotePicture:
        'la carte utilise une image qui n’est pas dans son fichier : cette image manquerait. Retirez-la de la carte, ou retirez le bloc.',
      mapOverlap: 'il est sur une carte et sous une autre. Déplacez-le, ou changez l’ordre des blocs.',
      mapRefused:
        'la carte ne peut pas être mise dans le fichier. Si son cadre a changé de taille, ouvrez-la de nouveau, puis exportez. Sinon, elle est endommagée ou trop lourde : simplifiez-la ou retirez-la.',
      noData: 'aucune donnée pour cette période. Vérifiez la période : le bloc sera exporté ainsi.',
      noBleed:
        'il touche le bord de la page, et ce qu’il dessine s’arrête là où l’imprimeur coupe : un filet blanc peut apparaître. Faites-le dépasser de la page de 3 mm, ou éloignez-le du bord.',
      missingAlt: 'il manque un texte alternatif. Ajoutez-le pour les personnes qui ne voient pas la page.',
      nothingToRead: 'La page n’a rien à lire : ni texte, ni bloc décrit. Ajoutez un titre ou un texte.',
      noTitle:
        'La page n’a pas de titre principal, qui donne son nom au fichier. Insérez un bloc « Titre » et écrivez-le.',
      emptyDrawing: 'il est vide, et sa description serait perdue. Remplissez-le ou retirez-le.',
      textOffSheet:
        'son texte est en tout ou partie hors de la feuille. Déplacez-le dans la page, ou raccourcissez-le.',
      offSheet: 'il est hors de la feuille. Déplacez-le dans la page.',
      titleOrder:
        'son titre serait lu avant le titre principal. Déplacez-le après lui. Si le titre principal est posé librement, retirez-le, puis insérez un bloc « Titre » : il ira dans le bandeau.',
      blankTitle: 'un titre n’est fait que d’espaces. Écrivez-le, ou retirez-le.',
    },
    // After the name of the block, as `problems`.
    styleRefused: {
      other:
        'la carte montre une couche d’une façon que son gestionnaire ne permet pas, ou une couche que MapStudio n’a pas pu vérifier. Changez son style ou retirez-la, puis réessayez.',
      'map-not-seen':
        'le Portal n’a pas montré cette carte à MapStudio, qui n’a pas pu la vérifier. Réessayez dans un instant. Si cela recommence, ouvrez-la dans le Portal pour voir si vous y avez encore accès.',
      'map-too-large':
        'cette carte web est trop grande pour être vérifiée. Dans le Portal, retirez-en des couches ou des dessins, puis réessayez.',
      'too-many-maps': 'sa page a plus de quatre cartes. Retirez celles qui sont en trop, puis réessayez.',
    },
    notMade: 'La page n’a pas pu être préparée. Rechargez l’application, puis réessayez.',
    failures: {
      invalid: 'MapStudio a refusé cette page. Rechargez l’application ou retirez des blocs, puis réessayez.',
      unauthenticated: 'Votre session a expiré. Reconnectez-vous, puis exportez de nouveau.',
      forbidden:
        'Vous n’avez pas le droit de faire cet export. Demandez-le à la personne qui gère MapStudio.',
      'no-source-access':
        'Vous ne pouvez pas ouvrir ce fichier : il montre une carte, une donnée protégée ou une couche que vous ne pouvez pas lire, ou que MapStudio n’a pas pu vérifier. Demandez-le à la personne à qui appartient l’infographie.',
      'not-found': 'Cette infographie n’existe plus. Revenez à la bibliothèque.',
      conflict: 'Cette infographie a été modifiée ailleurs. Rechargez l’application, puis réessayez.',
      'in-use': 'Cette infographie sert encore ailleurs. Rechargez l’application, puis réessayez.',
      locked: 'Cette infographie est ouverte ailleurs. Reprenez-la ici, puis réessayez.',
      'too-large':
        'Le fichier est trop lourd. Retirez une carte ou une image, ou simplifiez-la, puis exportez de nouveau.',
      quota: 'Trop de demandes à la suite. Attendez une minute, puis réessayez.',
      unavailable: 'MapStudio n’a pas pu faire le fichier. Réessayez dans un instant.',
      'export-quota':
        'Vous avez fait tous les exports permis aujourd’hui. Revenez demain, ou prévenez la personne qui gère MapStudio.',
      'assistant-quota':
        'Vous avez fait toutes les demandes permises aujourd’hui à l’assistant. Revenez demain.',
      'asset-quota':
        'Vos images prennent toute la place permise. Prévenez la personne qui gère MapStudio : elle peut l’agrandir.',
      'asset-count':
        'Vous avez déposé 200 images, le plus possible. Prévenez la personne qui gère MapStudio : elle peut les effacer.',
      'storage-quota':
        'Vos fichiers gardés prennent toute la place permise. Prévenez la personne qui gère MapStudio.',
      busy: 'Un autre export est en cours, le vôtre ou celui d’une autre personne. Réessayez dans quelques secondes.',
      'export-timeout':
        'La page est trop longue à dessiner. Retirez des blocs ou choisissez un format plus petit, puis réessayez.',
      unsupported: 'MapStudio ne fait pas ce fichier ici. Choisissez un autre fichier.',
      offline:
        'Le fichier n’est pas arrivé : le Portal ou MapStudio n’a pas répondu à temps, ou la connexion a été coupée. Vérifiez votre connexion, puis réessayez.',
      // Without a block: the maps together. With one: `mapRefused`.
      'map-refused':
        'Les cartes de la page sont trop lourdes pour le fichier. Simplifiez-les ou retirez-en une, puis réessayez.',
      'job-running': 'Un travail long est déjà en cours. Attendez sa fin ou annulez-le, puis réessayez.',
      'jobs-off': 'Les travaux longs ne sont pas activés. Demandez-les à la personne qui gère MapStudio.',
      'style-refused':
        'Une carte montre une couche d’une façon que son gestionnaire ne permet pas, ou une couche que MapStudio n’a pas pu vérifier. Changez son style ou retirez-la, puis réessayez.',
      'too-recent': 'Cette infographie demande une version plus récente. Rechargez l’application.',
      unreadable: 'MapStudio ne sait plus lire cette infographie. Signalez-la à la personne qui le gère.',
    },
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
      // Of a source with a threshold: what to take away.
      'protected-period': `${GUARDED} une seule période pour toute la page. Donnez à ce bloc la période de la page.`,
      'protected-entity': `${GUARDED} un seul territoire pour toute la page. Donnez à ce bloc celui de la page.`,
      'protected-split': `${GUARDED} pas de second regroupement. Retirez celui de ce bloc.`,
      'protected-reference': `${GUARDED} pas de référence. Retirez celle de ce bloc.`,
      'protected-grouping': `${GUARDED} un seul regroupement pour toute la page. Prenez ici celui du premier bloc, ou retirez l’un des deux.`,
      'protected-list': `${GUARDED} seulement les regroupements dont la liste est connue d’avance. Choisissez-en un autre, ou demandez cette liste à la personne qui gère MapStudio.`,
      'protected-measure': `${GUARDED} cet indicateur compte des valeurs différentes, et non des cas. Retirez-le de la page.`,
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
  },
  notFound: { title: 'Page introuvable', home: 'Revenir à la bibliothèque' },
} as const;
