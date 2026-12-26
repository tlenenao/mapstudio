import type { ThemeNote } from '@mapstudio/core';

const tokens: Record<ThemeNote['token'], string> = {
  primary: 'Couleur principale',
  accent: 'Accent',
  background: 'Fond',
  text: 'Texte',
  'title-font': 'Police des titres',
  'body-font': 'Police des textes',
};
const kinds: Record<ThemeNote['kind'], string> = {
  missing: 'Absente du thème : MapStudio garde la sienne.',
  transparent: 'Transparente dans le thème : MapStudio garde la sienne.',
  replaced: 'Remplacée : MapStudio n’a pas celle-ci, ou elle ne convient pas à une page imprimée.',
  adjusted: 'Assombrie pour rester lisible.',
};

/** Of the import of a theme, and of the form of a skin. On demand. */
export const themeTexts = {
  title: 'Importer un thème',
  cancel: 'Annuler',
  close: 'Fermer',
  retry: 'Réessayer',
  back: 'Choisir une autre application',
  choose: {
    title: 'Choisissez une application',
    intro:
      'MapStudio reprend les couleurs et les polices d’une application Experience Builder publiée, et rien d’autre.',
    search: 'Titre ou identifiant de l’application',
    searching: 'Recherche en cours…',
    count: (count: number) =>
      count === 0
        ? 'Aucune application trouvée. Essayez un autre mot, ou collez l’identifiant de l’application.'
        : count === 1
          ? 'Une application trouvée.'
          : `${count} applications trouvées.`,
    untitled: 'Application sans titre',
    modified: (day: string) => `Modifiée le ${day}`,
    unknownDay: 'Date inconnue',
    reading: 'Lecture du thème…',
    failures: {
      denied: 'Vous n’avez pas accès à cette application, ou elle n’existe pas.',
      token: 'Votre session est terminée. Rechargez la page, puis connectez-vous.',
      unpublished: 'Publiez d’abord cette application, puis réessayez.',
      notTheme: 'MapStudio n’a pas trouvé de thème dans cette application. Choisissez-en une autre.',
      other: 'Le portail n’a pas répondu. Vérifiez votre connexion, puis réessayez.',
    },
  },
  look: {
    title: 'Vérifiez le résultat',
    base: 'Style de la page',
    notes: 'Ce qui change par rapport au thème',
    noNote: 'Toutes les couleurs et les polices sont reprises telles quelles.',
    tokens,
    kinds,
    lighter: 'Éclaircie pour que les textes restent lisibles.',
    areas: 'Les aplats gardent la couleur du thème.',
    to: (from: string, to: string) => `${from} devient ${to}`,
    name: 'Nom de l’habillage',
    nameHint: 'Il n’apparaît que dans votre liste.',
    noName: 'Écrivez un nom de 100 caractères au plus.',
    save: 'Enregistrer et appliquer',
    saving: 'Enregistrement…',
    failures: {
      full: 'Vous avez déjà 20 habillages personnels, c’est le maximum. Retirez-en un, puis réessayez.',
      busy: 'MapStudio a refusé : trop d’habillages ont été importés, ou trop de demandes sont arrivées à la fois. Réessayez dans une minute. Si cela continue, demandez à la personne qui gère MapStudio.',
      other:
        'L’enregistrement n’a pas été confirmé. Fermez cette fenêtre, rechargez la page et regardez si l’habillage est dans la liste, avant de recommencer.',
    },
  },
  own: {
    title: 'Vos habillages importés',
    count: (count: number) => `${count} sur 20`,
    remove: 'Retirer',
    promote: 'Proposer à toute l’organisation',
    of: (action: string, name: string) => `${action} : ${name}`,
    removed: (name: string) =>
      `« ${name} » est retiré de votre liste. Les infographies qui l’utilisent le gardent.`,
    promoted: (name: string) =>
      `« ${name} » est proposé à toute l’organisation. Chaque personne le verra en rechargeant la page.`,
    already: (name: string) => `« ${name} » est déjà proposé à toute l’organisation.`,
    failed: 'Le changement n’a pas été confirmé. Vérifiez votre connexion, puis réessayez.',
  },
  form: {
    preview: 'Aperçu',
    incomplete: 'L’aperçu s’affichera quand toutes les couleurs seront écrites, par exemple #1f5a96.',
    adjusted: kinds.adjusted,
    lighter: 'Éclaircie : elle était trop foncée pour cet usage.',
    areas: 'Assombrie dans les graphiques pour rester lisible. Les aplats gardent la couleur.',
    greys: { surface: 'Fonds', line: 'Traits', muted: 'Textes discrets' },
    grey: (use: string, rank: number) => `${use}, couleur ${rank} :`,
    series:
      'Dans les graphiques, MapStudio change la clarté de ces couleurs, pour qu’on les distingue aussi sans leur teinte :',
    one: (rank: number) => `Couleur ${rank} :`,
    noSeries:
      'Ce style ne se sert pas de ces couleurs : ses graphiques ont une couleur de la charte et des gris.',
    alike: (pairs: readonly (readonly [number, number])[]) =>
      `Des couleurs se ressemblent trop dans les graphiques, au moins pour certaines personnes : ${pairs
        .map(([a, b]) => `${a} et ${b}`)
        .join(', ')}. Choisissez des teintes plus différentes.`,
    logo: 'Logo',
    noLogo: 'Aucun logo.',
    chooseLogo: 'Choisir un logo',
    replaceLogo: 'Changer le logo',
    removeLogo: 'Enlever le logo',
    logoHint: 'Un SVG, un PNG ou un JPEG. Toute personne connectée à MapStudio pourra le voir.',
    logoSending: 'Envoi du logo…',
    logoSent: 'Le logo est prêt. Publiez pour l’enregistrer.',
    logoAlt: 'Logo choisi',
  },
};
