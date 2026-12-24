# ADR-35 · Accessibilité : conformité WCAG 2.1 AA complète

- **Statut** : acceptée.
- **Contexte** : il fallait fixer le niveau d'accessibilité visé, pour un éditeur où beaucoup de gestes se font au pointeur.
- **Décision** : l'application vise la conformité WCAG 2.1 AA complète. Tout geste au pointeur a un équivalent au clavier. Un audit externe a lieu et l'état de conformité est publié à la mise en service.
- **Conséquences** : la CI joue les parcours P1 à P7 au clavier ; placement libre et rotation se pilotent aussi sans souris ; les PDF sont balisés.
