# ADR-02 · Données lues par le navigateur, sans compte de service

- **Statut** : acceptée, amendée par [ADR-60](0060-delegated-token-jobs.md) pour les travaux longs.
- **Contexte** : un compte Viewer doit suffire, les droits du Portal s'appliquent, et les serveurs MapStudio ne détiennent aucune donnée métier.
- **Décision** : le navigateur interroge les couches avec le jeton de la personne connectée. Une infographie s'actualise quand son auteur se connecte. Ni le service de rendu ni la passerelle ne reçoivent de jeton.
- **Conséquences** : aucune régénération nocturne ; sans connexion de l'auteur, il n'y a pas de nouvelle édition.
- **Écartées** : compte de service ; API servant de relais aux requêtes.
