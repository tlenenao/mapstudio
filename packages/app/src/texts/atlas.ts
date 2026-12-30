const plural = (count: number, one: string, many: string) => `${count} ${count > 1 ? many : one}`;

export const texts = {
  title: 'Créer un atlas',
  help: 'Un atlas répète cette page pour chaque entité choisie, avec ses propres chiffres.',
  output: 'Fichier',
  outputs: { pdf: 'Un seul PDF', zip: 'Un PDF par entité (ZIP)' },
  about: {
    pdf: 'Il commence par une couverture et un sommaire, et se termine par un index.',
    zip: 'Un fichier ZIP réunit les PDF : une page chacun, sans couverture, sommaire ni index.',
  },
  pdf: 'Type de PDF',
  pdfs: { pdf: 'PDF ordinaire', 'pdf-accessible': 'PDF accessible', 'pdf-printer': 'PDF pour l’imprimeur' },
  printer:
    'En quatre encres, avec fond perdu et traits de coupe. Exportez d’abord une page seule en PDF pour un imprimeur : l’éditeur dit ce qui s’arrête au bord. Faites valider le fichier par l’imprimeur.',
  accessible:
    'Il peut être lu par un lecteur d’écran, et gardé en archive. Il est contrôlé automatiquement : cela ne remplace pas un essai avec un lecteur d’écran.',
  working: 'Lecture de la page…',
  zoning: 'Zonage',
  order: 'Ordre des pages',
  orders: { name: 'Par nom', code: 'Par code' },
  entities: 'Entités',
  search: 'Chercher une entité',
  all: 'Tout choisir',
  none: 'Ne rien choisir',
  found: (count: number) => plural(count, 'entité trouvée', 'entités trouvées'),
  chosen: (count: number, pages: number) =>
    `${plural(count, 'entité choisie', 'entités choisies')}, ${plural(pages, 'page', 'pages')} en tout.`,
  files: (count: number) =>
    `${plural(count, 'entité choisie', 'entités choisies')}, ${plural(count, 'fichier', 'fichiers')} en tout.`,
  fixed: (count: number) =>
    count > 1
      ? 'Ces textes ne changent pas d’une entité à l’autre. Ils contiennent un chiffre, ou le nom d’une entité : ils peuvent être faux sur les autres pages.'
      : 'Ce texte ne change pas d’une entité à l’autre. Il contient un chiffre, ou le nom d’une entité : il peut être faux sur les autres pages.',
  areRight: 'J’ai vérifié : ils conviennent à toutes les entités choisies',
  isRight: 'J’ai vérifié : il convient à toutes les entités choisies',
  next: 'Continuer',
  close: 'Fermer',
  again: 'Réessayer',
  notRead: 'La page ou ses entités n’ont pas pu être lues. Réessayez dans un instant.',
  maps: 'Lecture des cartes…',
  framing: {
    all: 'Chaque carte sera cadrée sur l’entité de sa page.',
    replaced: (names: string) => `Votre cadrage sera remplacé : ${names}.`,
    kept: (names: string) => `Garde son cadrage, pour situer une autre carte : ${names}.`,
  },
  /** `why`: a whole sentence. */
  map: (name: string, why: string) => (name ? `Carte « ${name} » : ${why}` : why),
  oneScale: (title: string) =>
    `la couche « ${title || 'sans nom'} » ne peut pas être imprimée à l’échelle de chaque entité : une partie de son dessin dépend de l’échelle, ou n’est pas lue sur un serveur. Masquez-la, ou changez son style.`,
  projections:
    'elle n’a pas la même projection qu’une autre carte de la page. Choisissez des cartes de même projection.',
  notSaved: 'La page n’est pas enregistrée : l’atlas en a besoin. Enregistrez-la, puis réessayez.',
  refusals: {
    nothing: 'Choisissez au moins une entité.',
    'too-many': (max: number) => `Choisissez ${max} entités au plus : le reste ira dans un autre atlas.`,
    'too-many-files': (max: number) =>
      `Choisissez ${max} entités au plus : chaque PDF pour l’imprimeur contient son profil de couleurs, et le ZIP serait trop lourd. Ou choisissez un seul PDF.`,
    'too-long':
      'Un seul fichier ne peut pas contenir toutes ces pages. Choisissez moins d’entités, ou un format plus grand.',
    protected:
      'Ces données ont un seuil de protection : elles ne peuvent pas être réunies dans un atlas. En comparant ses pages, on retrouverait les petits nombres masqués.',
    pages:
      'Cette infographie a plusieurs pages, et un atlas n’en répète qu’une. Dupliquez-la, gardez dans la copie la seule page à répéter, puis créez l’atlas depuis cette copie.',
    'no-zoning': 'Les indicateurs de cette page ne se répartissent dans aucun zonage.',
    'no-outlines': (zoning: string) =>
      `Les cartes doivent être cadrées sur chaque entité, et le zonage « ${zoning} » n’a pas de contours. Choisissez un autre zonage, ou retirez les cartes de la page.`,
    'no-map':
      'Un atlas accessible ne peut pas encore contenir de carte. Choisissez le PDF ordinaire, ou retirez les cartes de la page.',
    'not-own': 'Seule la personne à qui appartient cette infographie peut en faire un atlas.',
  },
};
