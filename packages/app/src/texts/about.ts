// Each sentence about data tells what the code does: change both together.
export const texts = {
  title: 'À propos de MapStudio',
  intro: 'MapStudio compose des infographies à partir des données de votre Portal ArcGIS.',
  parts: 'Sur cette page',
  contact: 'Contact : voir la personne qui administre le service.',
  // Only a person can write these. Remove each one once it is done.
  todo: 'À compléter ou à relire par une personne :',
  accessibility: {
    title: 'Accessibilité',
    todo: 'l’audit, la déclaration d’accessibilité, l’adresse où signaler un problème et les voies de recours.',
    paragraphs: [
      'L’audit de conformité n’a pas encore été fait. MapStudio ne déclare aucune conformité.',
      'L’objectif est de respecter les règles WCAG 2.1, niveau AA. C’est un objectif, pas un résultat.',
      'Des contrôles automatiques passent à chaque modification de MapStudio. Ils ne trouvent qu’une partie des défauts : ils ne remplacent ni un audit, ni l’essai d’une personne qui utilise un lecteur d’écran ou le clavier seul.',
      'Quelque chose vous bloque ? Dites-le à la personne qui administre le service : sur quelle page, ce que vous vouliez faire et avec quel outil.',
    ],
  },
  data: {
    title: 'Données personnelles',
    todo: 'le responsable du traitement, son but et sa base légale, qui reçoit les données, combien de temps elles sont gardées, comment exercer ses droits et à qui se plaindre. Cette partie est à faire relire par la personne chargée de la protection des données.',
    intro:
      'Cette partie décrit ce que fait le logiciel. Elle ne remplace pas l’information que votre organisation vous doit sur vos données.',
    kept: {
      title: 'Ce que MapStudio garde',
      items: [
        'Votre nom d’utilisateur du Portal, à côté de ce que vous créez, modifiez, déposez ou publiez, et des limites réglées pour vous. Votre mot de passe n’est jamais transmis à MapStudio.',
        'Vos infographies, avec les textes et les tableaux que vous y écrivez, leurs versions, et la date de chaque modification.',
        'Les images que vous déposez.',
        'Les styles de cartes que vous enregistrez, et les groupes avec qui vous les partagez.',
        'Une trace de chaque export réussi : le type de fichier, la date, la révision, votre nom d’utilisateur et une empreinte.',
        'Une copie de vos exports, si l’infographie est à vous et s’il reste de la place. Si elle est seulement partagée avec vous, votre fichier n’est pas gardé.',
        'Les éditions figées de vos infographies, avec leurs chiffres et leurs fichiers.',
        'Des mesures anonymes : la durée de quelques actions, et l’endroit de notre code où une erreur est arrivée. Ni votre nom, ni un titre, ni une valeur n’en font partie. La base n’en garde que des nombres par jour.',
      ],
    },
    read: {
      title: 'Les données de vos couches',
      items: [
        'Votre navigateur les lit avec vos droits. MapStudio enregistre quelles données montrer, et non les données elles-mêmes.',
        'Quelques valeurs restent pourtant dans l’infographie : celles que vous choisissez, par exemple dans un filtre, et, pour une carte, les bornes et les catégories de son style. Un style enregistré les garde aussi.',
        'Pendant un export, les valeurs affichées sur la page passent par MapStudio. Si l’infographie est à vous, elles restent dans la copie du fichier et dans vos éditions figées. Sinon, MapStudio ne les garde pas.',
        'Le fichier exporté porte votre nom d’utilisateur, la date et la révision dans ses propriétés : pensez-y avant de le diffuser.',
      ],
    },
    device: {
      title: 'Sur votre appareil',
      items: [
        'Votre navigateur garde un brouillon de vos infographies, pour qu’une coupure ne vous fasse rien perdre. Quand vous vous déconnectez, seules y restent les infographies dont des modifications n’ont pas encore été envoyées.',
        'Votre session dans MapStudio prend fin quand vous fermez l’onglet.',
      ],
    },
    time: {
      title: 'Combien de temps',
      items: [
        'Les mesures anonymes sont effacées après 400 jours.',
        'Une infographie supprimée reste 30 jours à la corbeille, puis elle est effacée, avec ses versions et la trace de ses exports. Si elle a une édition figée, elle est gardée sans limite, sauf si vous demandez à tout effacer.',
        'La copie d’un export est effacée après 90 jours. Une édition figée est gardée sans limite.',
        'Une image dont plus rien ne se sert est effacée après 30 jours au moins.',
        'Le journal des actions, avec votre nom d’utilisateur, est effacé après 12 mois. Vos notifications le sont 30 jours après leur lecture, ou après 90 jours.',
        'Le reste n’est pas effacé de lui-même, comme vos infographies et les styles que vous enregistrez.',
        'La personne qui administre le service peut aussi en garder des sauvegardes.',
        'Pour faire effacer ce qui vous concerne, adressez-vous à la personne qui administre le service.',
      ],
    },
  },
  licences: {
    title: 'Licences',
    todo: 'la licence de MapStudio, et une relecture de cette liste.',
    intro: 'MapStudio s’appuie sur le travail d’autres personnes. Chaque élément garde sa licence.',
    items: [
      ['Polices Source Sans 3 et Source Serif 4', 'SIL Open Font License 1.1'],
      ['Pictogrammes Lucide, dont certains viennent de Feather', 'ISC et MIT'],
      ['React, Tiptap, Zod, Fastify et pdf-lib', 'MIT'],
      ['React Aria', 'Apache 2.0'],
      ['D3', 'ISC'],
      ['Règles françaises de coupure des mots, hyph-fr', 'MIT'],
      ['Ghostscript, programme séparé qui prépare les fichiers pour l’imprimeur', 'AGPL 3.0'],
      ['SDK des cartes ArcGIS, si votre service propose les cartes', 'contrat d’Esri'],
    ],
    paragraphs: [
      'La liste complète, avec les versions, est jointe à chaque installation. Demandez-la à la personne qui administre le service.',
      'La licence de MapStudio lui-même n’est pas encore choisie.',
      'Les données que vous montrez gardent la licence de qui les publie : citez toujours leur source.',
    ],
  },
} as const;
