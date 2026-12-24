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

**Non vérifié** : audit humain ; autre validateur ; vraie carte SVG d'un service ArcGIS, celle de l'essai étant dessinée à la main ; plusieurs pages ; autres polices ; exécution dans l'image de rendu ; balisage de Chromium après une mise à jour, car il n'est pas garanti ; lignes figées d'[ADR-32](0032-frozen-line-breaks.md), qui changent la structure du texte.
