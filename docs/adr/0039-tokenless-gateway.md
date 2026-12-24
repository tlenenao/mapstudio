# ADR-39 · Passerelle sans jeton dans le service

- **Statut** : acceptée, prise par défaut ; précise [ADR-30](0030-one-service-one-renderer.md).
- **Contexte** : [ADR-30](0030-one-service-one-renderer.md) loge la passerelle dans le service même qui valide les jetons.
- **Décision** : le contrôle d'accès absorbe le jeton et ne passe au module passerelle qu'une identité et un contexte. Le type d'entrée de ce module ne comporte aucun champ pour un jeton.
- **Conséquences** : un test automatique vérifie qu'aucun jeton n'apparaît dans les entrées ou les journaux de la passerelle et du service de rendu.
