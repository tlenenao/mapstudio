# ADR-07 · Habillages fixes, habillages d'organisation et import de thème

- **Statut** : acceptée, étend la recommandation initiale (trois habillages fixes).
- **Contexte** : le rendu doit pouvoir varier sans perdre sa cohérence, et reprendre l'identité d'applications Experience Builder déjà en place.
- **Décision** : trois habillages sont fournis : Éditorial, Institutionnel et Sobre. L'administrateur peut en créer d'autres. Le thème d'une application Experience Builder (couleurs et typographies) peut être importé pour produire un habillage.
- **Conséquences** :
  - Le thème est lu dans l'item de l'application avec le jeton de la personne ; le spike S3 vérifie qu'un compte Viewer suffit.
  - Ses couleurs deviennent les jetons primaire, accent et neutres. Une police absente du catalogue cède la place à celle de la charte.
  - Contraste et corps minimal s'appliquent toujours.
  - Un auteur se sert d'un thème importé pour ses documents ; l'administrateur peut en faire un habillage d'organisation.
- **Écartées** : un seul habillage ; les trois habillages fixes sans extension.
