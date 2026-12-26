/** Of the form of a skin. On demand, and apart from the import of a theme. */
export const skinFormTexts = {
  preview: 'Aperçu',
  incomplete: 'L’aperçu s’affichera quand toutes les couleurs seront écrites, par exemple #1f5a96.',
  adjusted: 'Assombrie pour rester lisible.',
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
};
