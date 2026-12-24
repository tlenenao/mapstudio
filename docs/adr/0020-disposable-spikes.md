# ADR-20 · Spikes jetables en phase 0

- **Statut** : acceptée, amendée par [ADR-67](0067-autonomous-execution.md) (spike en échec).
- **Contexte** : plusieurs choix techniques reposent sur des hypothèses à vérifier avant de construire.
- **Décision** : des expériences courtes, menées hors TDD, lèvent ces risques ; leur code est supprimé et leur résultat consigné en ADR avant la phase 1. Aux six premières (S1 à S6) s'ajoutent S7 ([ADR-50](0050-accessible-pdf-profile.md), [ADR-51](0051-archival-format.md)) et S8 ([ADR-60](0060-delegated-token-jobs.md)).
- **Conséquences** : le dépôt ne reçoit jamais ce code ; un échec rouvre la décision visée ([ADR-05](0005-print-shop-profile.md), [ADR-07](0007-themes-and-theme-import.md), [ADR-11](0011-pdf-map-overlay.md), [ADR-15](0015-token-storage.md) ou [ADR-32](0032-frozen-line-breaks.md) pour les premiers spikes).
