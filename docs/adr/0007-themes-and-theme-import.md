# ADR-07 · Habillages fixes, habillages d'organisation et import de thème

- **Statut** : acceptée, étend la recommandation initiale (trois habillages fixes) ; spike S3 : couleurs lues, polices par leur nom seulement.
- **Contexte** : le rendu doit pouvoir varier sans perdre sa cohérence, et reprendre l'identité d'applications Experience Builder déjà en place.
- **Décision** : trois habillages sont fournis : Éditorial, Institutionnel et Sobre. L'administrateur peut en créer d'autres. Le thème d'une application Experience Builder (couleurs et typographies) peut être importé pour produire un habillage.
- **Conséquences** :
  - Le thème est lu dans l'item de l'application avec le jeton de la personne ; le spike S3 vérifie qu'un compte Viewer suffit.
  - Ses couleurs deviennent les jetons primaire, accent et neutres. Une police absente du catalogue cède la place à celle de la charte.
  - Contraste et corps minimal s'appliquent toujours.
  - Un auteur se sert d'un thème importé pour ses documents ; l'administrateur peut en faire un habillage d'organisation.
  - Les graphiques d'Institutionnel (`institutional@1`) ont changé de couleurs après sa première écriture, pour rester distincts sans leur teinte. Le numéro n'a pas changé : aucune page n'était encore en service. Une fois MapStudio en service, un tel changement demande une nouvelle version de l'habillage.
- **Écartées** : un seul habillage ; les trois habillages fixes sans extension.

## Résultat du spike S3 (2026-12-24)

**Question** : peut-on lire les couleurs, les polices et le logo d'une application ou d'un portail existant ?

**Verdict** : oui pour les couleurs, en partie seulement pour les polices, dont on n'obtient au mieux que le nom. Essai en lecture anonyme, sur des portails et applications publiés par Esri.

| Mesure | Résultat |
| --- | --- |
| Sources converties en jetons | 11 |
| Couleur primaire lue dans la source | 8 sur 11 ; une neuvième, non personnalisée, vient du code d'Esri |
| Primaire trop peu contrastée pour du texte ou un trait (moins de 3:1) | 3 sur ces 9 |
| Applications Experience Builder lues qui personnalisent leur police | 0 sur 19 |

**Règles** :

- L'import reprend les couleurs. Palette de graphiques et tailles viennent toujours de MapStudio.
- Il lit la version publiée, jamais le brouillon, et gère les deux générations de thèmes d'Experience Builder. Dans l'ancienne, la couleur « secondary » est un gris : elle va aux neutres, et l'accent vient de la primaire.
- L'item ne contient que les écarts au thème de base. **Les valeurs des thèmes standard d'Esri sont lues à l'import. Elles ne sont livrées avec MapStudio qu'une fois le droit de les copier confirmé**, ce qui n'est pas établi. Thème inconnu : repli sur l'habillage MapStudio.
- Limite de cette lecture : le fichier du thème `default` est vide et le chemin des thèmes change à chaque version. Sans copie autorisée, les couleurs non personnalisées de ce thème ne se lisent pas : l'import prend celles de l'habillage MapStudio et le dit à l'auteur.
- La couleur d'origine sert aux aplats. Des variantes corrigées servent au texte (4,5:1) et aux traits (3:1) ; l'auteur voit l'écart.
- Une police absente du catalogue est remplacée et l'auteur averti. Un nom de police ne donne aucun droit de l'incorporer. Les étiquettes de carte demandent une police connue du serveur, pas celle du thème.
- Les valeurs sont analysées puis réécrites. Aucune ressource désignée par le thème n'est chargée, sauf un logo hébergé par le portail configuré. Son type réel et sa taille sont contrôlés ; un SVG est refusé ou assaini. Ce contrôle du logo n'a pas été essayé.

Le thème partagé du portail est une autre source lisible, la plus simple, et la seule des deux qui donne un logo. L'ajouter étendrait la décision : à trancher avant de réaliser l'import.

**Non vérifié** : compte Viewer ; applications du Portal cible ; application et thème partagé en version 11.5, le portail d'exemple n'en offrant pas ; police personnalisée dans une application ; fidélité à l'écran ; droits sur les polices.
