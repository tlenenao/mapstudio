# ADR-72 · Définition en version 2, et brouillons d'une version antérieure

- **Statut** : acceptée ; s'appuie sur [ADR-06](0006-edit-lock-and-versions.md), [ADR-12](0012-editor-state.md) et [ADR-47](0047-manual-data.md).
- **Contexte** : la première version de la définition ne prévoit ni tableau partagé, ni options de graphique, ni second regroupement. Beaucoup de fonctions à venir en ont besoin. Au moment de la mise à jour, trois sortes de travaux existent encore dans l'ancienne forme : les définitions de la base, les modifications en attente dans un navigateur, et celles qu'envoie un onglet resté ouvert.
- **Décision** :
  - **Tout ce qui est prévu entre en une fois**, avec des valeurs neutres : une seule migration, et non une par fonction.
  - **La migration est une fonction pure.** Elle écrit elle-même ses valeurs neutres, sans les prendre dans le code courant : son résultat ne change pas quand ce code change. Ce qu'elle ne comprend pas reste en place, et le schéma le refuse en donnant sa position.
  - **La base n'est pas convertie.** Une définition est migrée à chaque lecture, et écrite dans la nouvelle forme à la modification suivante.
  - **Les modifications en attente d'un ancien brouillon sont appliquées à l'ancienne définition**, puis le résultat est migré. Elles deviennent une seule modification, qui remplace chaque partie de la définition qui diffère. Le brouillon enregistré reste dans l'ancienne forme jusqu'à ce que le nouveau soit écrit.
  - **Un envoi déjà parti est oublié.** S'il avait abouti, la révision a changé, et le conflit habituel s'affiche : la personne choisit.
  - **Chaque écriture porte la version de la définition qu'elle modifie.** Sans elle, c'est la version 1. Si elle diffère de celle du service, l'écriture est refusée comme un conflit, un code que l'ancienne application connaît. Celle-ci relit alors la définition, la trouve trop récente et propose de recharger.
- **Conséquences** :
  - Une modification reprise d'un ancien brouillon s'annule en bloc, et compte pour une.
  - Si un envoi avait abouti juste avant la mise à jour, sans que sa réponse arrive, la personne voit un conflit avec sa propre modification. Rien n'est perdu.
  - Le journal des modifications contient des patchs des deux formes. Les rejouer demande de migrer entre les deux.
  - **Une définition de version 1 qui dépasse les nouvelles limites des tableaux saisis, dix tableaux et 300 000 caractères en tout, n'est plus lisible.** Elle reste intacte en base. L'éditeur de la version 1 ne crée aucun tableau : seule une définition écrite à la main ou par l'API est concernée. Il en va de même d'une définition qui atteignait presque les 50 000 valeurs, puisque la nouvelle forme en ajoute.
  - Après un retour à l'application précédente, une définition déjà écrite en version 2 est annoncée comme trop récente. Elle n'est pas modifiée.
- **Écartées** : une migration par fonction, qui ferait autant de versions à lire pour toujours ; la conversion de la base au déploiement, qui empêche de revenir en arrière ; la conversion de chaque patch d'un brouillon, car un patch n'a de sens que dans la forme pour laquelle il est écrit ; un nouveau code d'erreur, que l'ancienne application ne connaît pas.
