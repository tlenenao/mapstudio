// Every text of the interface.
export const texts = {
  loading: 'Chargement…',
  library: { title: 'Bibliothèque' },
  editor: { title: 'Éditeur' },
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
