# ADR-11 · Cartes incrustées par superposition PDF

- **Statut** : acceptée, en écart avec la recommandation initiale (SVG par défaut, arbitré par une expérience) ; spike S1 : seuil tenu sur un service 12.1, à confirmer en 11.5.
- **Contexte** : les cartes doivent être aussi fidèles que possible au rendu ArcGIS dès la première version.
- **Décision** : le service d'impression fournit chaque carte en PDF (`MAP_ONLY`), aux dimensions et à l'échelle du cadre ; elle est placée comme objet vectoriel dans le PDF de la page.
- **Conséquences** :
  - Trois couches se superposent : la page sans carte, les cartes, puis ce qui les recouvre (légende flottante, annotations) sur fond transparent.
  - Le PNG est tiré du PDF final. L'export SVG redemande la carte en SVG.
  - La conversion PDF/X d'[ADR-05](0005-print-shop-profile.md) vient après la superposition.
  - Le spike S1 mesure le calage à 0,1 mm et contrôle les polices des étiquettes.
  - Le profil accessible d'[ADR-50](0050-accessible-pdf-profile.md) et le profil archive d'[ADR-51](0051-archival-format.md) n'utilisent pas cette superposition.
- **Écartées** : SVG intégré à la page par défaut ; image à 300 dpi.

## Résultat du spike S1 (2026-12-24)

**Question** : une carte `MAP_ONLY` en PDF peut-elle être incrustée avec pdf-lib à 0,1 mm près, en restant vectorielle et avec ses polices intégrées ?

**Verdict** : oui, sur le service d'impression public d'Esri en version 12.1. Le résultat n'est pas établi pour ArcGIS Enterprise 11.5.

| Écart maximal, du cadre de 180 × 120 mm à l'A0 | Mesure | Seuil |
| --- | --- | --- |
| Échelle envoyée, taille propre, mesure sur image à 1200 dpi | 0,0067 mm | 0,1 mm |
| Échelle envoyée, taille propre, coordonnées des tracés | 0,0020 mm | 0,1 mm |
| Sans échelle, taille propre, rapport d'emprise différent de 4 % | 3,4 mm | 0,1 mm |

Couches, étiquettes et tuiles vectorielles restent vectorielles ; seuls de petits symboles des tuiles sont des images. À l'écran, de fins traits apparaissent au bord de ces tuiles. Un fond en tuiles image s'imprime en image sans rastériser le reste. Toutes les polices trouvées étaient intégrées. Les étiquettes Arcade et la reprojection par le serveur ([ADR-49](0049-map-projection.md)) fonctionnent dans les cas essayés.

**Règles** :

- La requête porte toujours l'échelle ; l'emprise ne fixe que le centre.
- La carte garde la taille propre de son PDF, centrée sur le cadre et rognée par lui, jamais étirée. Sa position se compte depuis le haut de la page : Chromium arrondit le format, ce qui a créé 0,17 mm d'écart en partant du bas (spike S2).
- L'impression est demandée à 300 dpi au moins, car la taille est arrondie au pixel.
- Le fond transparent est demandé explicitement quand la page doit apparaître dessous.
- Le serveur remplace une police inconnue par Arial sans avertir : l'éditeur contrôle les polices avant l'impression.
- La page garantit la mention des sources, sans compter sur le service.
- Le PDF reçu est en RVB sans profil, avec transparences et calques. La déclaration des calques se perd à l'incrustation : la conversion d'[ADR-05](0005-print-shop-profile.md) la reconstruit.

**Non vérifié** : version 11.5 et Portal cible ; couches sécurisées ; position du fond par rapport aux couches ; rotation ; autres projections que Web Mercator et une projection UTM ; couches issues d'un service ; symboles image et images produites par le SDK (effets, regroupements) ; polices, origines autorisées et charge du serveur cible ; autres lecteurs PDF ou RIP ; fond réel au-delà de l'A3 ; impression sur papier.
