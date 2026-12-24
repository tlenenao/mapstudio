# ADR-06 · Verrou d'édition et versions

- **Statut** : acceptée.
- **Contexte** : deux personnes modifient rarement la même infographie en même temps, et la co-édition en temps réel est coûteuse.
- **Décision** : une infographie n'a qu'un éditeur à la fois. Le verrou tombe après 15 minutes sans activité et le propriétaire peut le reprendre. Les autres personnes consultent ou dupliquent.
- **Conséquences** : un historique de patchs et des versions nommées suffisent, sans CRDT ; un bandeau indique qui édite.
- **Écartées** : co-édition en temps réel, quel que soit le lot.
