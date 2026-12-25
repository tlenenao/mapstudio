# ADR-50 · Profil PDF accessible distinct

- **Statut** : acceptée ; spike S7 : conforme selon veraPDF, audit humain requis.
- **Contexte** : il fallait décider comment produire un PDF accessible, à côté des profils destinés à l'impression.
- **Décision** : un profil à part produit un PDF balisé où les cartes sont des figures SVG avec texte alternatif, sans superposition ni PDF/X.
- **Conséquences** : l'ordre de lecture vient du gabarit ; le spike S7 vérifie le balisage avec un validateur PDF/UA.

## Résultat du spike S7 (2026-12-24)

**Question** : le PDF balisé de Chromium peut-il être valide en PDF/UA-1, avec la carte en figure munie d'un texte alternatif ?

**Verdict** : il est **conforme selon veraPDF 1.30.4** après corrections. **Cela n'établit pas qu'il est accessible** : un audit humain avec un lecteur d'écran reste requis et n'a pas été fait.

| Règles PDF/UA-1 en échec | Nombre | Seuil |
| --- | --- | --- |
| Sortie brute de Chromium | 6 | 0 |
| Après post-traitement | 1 | 0 |
| Après post-traitement et règles HTML | 0 | 0 |

**Règles** :

- Une carte ou un graphique est un `<svg>` avec `role="img"` et `aria-label`, hors de tout élément `<figure>`. Sans `role`, le texte alternatif se perd sans message. Un SVG vide fait disparaître la figure : le cadre peint au moins un aplat.
- Les niveaux de titre ne sautent pas. Tout caractère existe dans les polices intégrées.
- Le post-traitement ajoute les métadonnées XMP, la description des liens, la correspondance des types de balises et le marquage du décor. Il corrige aussi l'apostrophe, mal associée avec la police d'essai : à revoir pour chaque police.
- veraPDF accepte un ordre de lecture faux, un texte alternatif « image » et un tableau sans en-têtes. Un test à nous compare donc l'arbre des balises au gabarit et exige des en-têtes ; la qualité du texte alternatif demande une relecture humaine.

Une carte PDF incrustée ([ADR-11](0011-pdf-map-overlay.md)) peut aussi être balisée et rester conforme selon veraPDF. Le SVG reste un choix, non une contrainte technique.

## Mise en place (tâche 1.14b)

- Une carte est un `<img>` tiré de son fichier SVG, et non un `<svg>` : ses scripts, liens et requêtes sont inertes, et le PDF garde des vecteurs. Une image que ce fichier prend ailleurs (`image` ou `feImage` dont l'adresse n'est ni `data:` ni `#`) manquerait sans un mot : la carte est refusée, avant l'export et par le rendu.
- Les SVG des cartes d'une page pèsent 4 Mo au plus ensemble, pour la mémoire du rendu.
- L'écran d'export signale avant l'export ce que Chromium laisserait de côté sans le dire : rien à lire, dessin vide, bloc ou texte hors de la feuille, titres dans le désordre, texte plus haut que son bloc, page sans titre principal alors que le fichier en prend le nom.
- Les balises sont complétées dans un fil à part, arrêté par l'annulation ou le délai : 256 Mo de mémoire et 32 Mo de contenu décompressé au plus. Au-delà, l'export est refusé sur la carte la plus lourde.

**Limites connues**, lues dans le code et non reproduites :

- La taille d'un SVG ne borne pas le travail de Chromium. Sous les 4 Mo, des filtres, une très grande image incluse ou des `<use>` imbriqués ne sont ni limités ni mesurés. Deux exports de suite qui expirent dans Chromium déclarent le rendu en mauvaise santé pendant 120 s (`browsers.ts`).
- Les textes d'une carte utilisent les polices du système du rendu, une police à empattements dans les fichiers de la CI. Un caractère absent d'une vraie carte ne serait pas signalé.

**Non vérifié** : audit humain ; autre validateur ; vraie carte SVG d'un service ArcGIS, celle de l'essai étant dessinée à la main ; plusieurs pages ; autres polices ; balisage de Chromium après une mise à jour, car il n'est pas garanti ; lignes figées d'[ADR-32](0032-frozen-line-breaks.md), qui changent la structure du texte.

## Contrôle croisé (tâche 1.18)

Avec les lignes figées, le PDF accessible porte les mêmes textes aux mêmes places que le PDF standard, et reste conforme selon veraPDF sur les quatre pages de référence et douze pages variées. Les croix d'essai des cartes SVG sont à 0,017 mm au plus de leur place, pour un seuil de 0,1 mm : Chromium cale les bords d'une image sur un pixel entier, donc la carte est dessinée seize fois plus grande, puis réduite par une transformation.

Les pages sont aussi comparées en image, par carrés de 2 mm : 3 niveaux d'écart sur 255 au plus, davantage au bord d'un aplat, que Chromium cale à un pixel près (0,26 mm).

Une ligne dont les espaces de fin ont un style à eux faisait échouer l'export : Chromium ne leur donne pas de balise s'ils tombent hors du cadre. Ces espaces sont maintenant dessinés avec les lettres qui les précèdent.

L'arbre des balises n'est comparé à une liste écrite par une personne que pour les pages de référence.

**Toujours non vérifié** : audit humain avec un lecteur d'écran, lecture dans Acrobat, poste Windows 11.
