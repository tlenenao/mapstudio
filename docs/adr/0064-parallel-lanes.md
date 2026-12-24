# ADR-64 · Voies parallèles selon la machine

- **Statut** : acceptée, amendée par [ADR-66](0066-linux-wsl-development.md) (quota du poste partagé).
- **Contexte** : les tâches indépendantes peuvent avancer ensemble, dans la limite des ressources du poste.
- **Décision** : le nombre de voies est le plus grand que permettent cœurs et mémoire libres, entre 1 et 6, et se recalcule à chaque phase. La formule figure dans le plan maître.
- **Conséquences** : chaque tâche annonce ses dépendances et sa zone ; les voies ne partagent aucun état ; les fusions se font une par une ; une seule voie à la fois sollicite une ressource externe limitée ; les limites d'usage de l'agent de code sont atteintes plus vite.
- **Écartées** : une tâche à la fois ; nombre de voies constant.
