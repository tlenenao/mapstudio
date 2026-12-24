# ADR-33 · Assistant sur un serveur de modèle interne

- **Statut** : remplacée par [ADR-42](0042-pluggable-model-provider.md).
- **Contexte** : le lot 2 devait s'appuyer sur un serveur vLLM interne supposé disponible, ce qui n'est pas le cas.
- **Décision** : servir le modèle de l'assistant depuis ce serveur. Cette décision ne s'applique plus ; un tel serveur reste une cible possible en production.
- **Conséquences** : s'il devient disponible, sa capacité partagée sera mesurée ; un modèle de 9B reste le recours si la latence l'impose.
