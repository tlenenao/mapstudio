import { sentence } from '../texts.ts';
import { exportEntryTexts } from './export-entry.ts';
import { outputs } from './outputs.ts';

/** Of the export of a page: not in the first files of the other screens. */
export const exportTexts = {
  ...exportEntryTexts,
  blockTitle: 'Exporter un bloc',
  ofBlock: (name: string) => `Le bloc « ${name} » seul, en SVG, à sa taille et avec son texte.`,
  title: 'Exporter la page',
  output: 'Fichier',
  outputs,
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
    heavyMap: 'les cartes sont trop lourdes pour ce fichier, celle-ci surtout. Simplifiez-la ou retirez-la.',
    remotePicture:
      'la carte utilise une image qui n’est pas dans son fichier : cette image manquerait. Retirez-la de la carte, ou retirez le bloc.',
    mapOverlap: 'il est sur une carte et sous une autre. Déplacez-le, ou changez l’ordre des blocs.',
    mapRefused:
      'la carte ne peut pas être mise dans le fichier. Si son cadre a changé de taille, ouvrez-la de nouveau, puis exportez. Sinon, elle est endommagée ou trop lourde : simplifiez-la ou retirez-la.',
    // `what`: in words that a reader does not find for this block.
    unsaidFilter: (what: string) =>
      `ses chiffres sont filtrés (« ${what} »), et un lecteur ne le sait pas. Dites-le dans son nom, ou dans les sources avec son nom.`,
    unsaidOwn: (name: string) =>
      `« ${name} » est une statistique propre à cette infographie, et les sources ne la citent pas. Ajoutez-la aux sources.`,
    ownCause: (name: string) =>
      `des valeurs sont protégées à cause de la statistique propre du bloc « ${name} ». Pour les revoir, redonnez à celui-ci un indicateur du catalogue.`,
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
    forbidden: 'Vous n’avez pas le droit de faire cet export. Demandez-le à la personne qui gère MapStudio.',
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
    'series-quota': 'Vous avez lancé toutes les séries permises aujourd’hui. Revenez demain.',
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
};
