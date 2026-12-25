# ADR-05 · Profil imprimeur PDF/X-4 dès la phase 1

- **Statut** : acceptée, en écart avec la recommandation initiale (attendre un besoin confirmé) ; spike S2 : conversion possible, critère non atteint tel quel, avis d'un imprimeur requis.
- **Contexte** : pouvoir confier un export à un imprimeur professionnel est un atout majeur du produit.
- **Décision** : la phase 1 livre un profil « Imprimeur » : PDF/X-4 en CMJN avec profil ICC, 3 mm de fonds perdus et traits de coupe.
- **Conséquences** :
  - Chromium ne sort que du RVB : le PDF terminé est converti en dernière étape.
  - Le spike S2 choisit l'outil : Ghostscript (AGPL, licence à valider pour l'usage prévu) ou un outil commercial.
  - ISO Coated v2 / FOGRA39 est le profil par défaut ; celui de l'imprimeur peut le remplacer.
  - Le noir des textes est contrôlé. La sortie de phase 1 exige un fichier accepté par un imprimeur.
- **Écartées** : option livrée plus tard ; pas de profil imprimeur.

## Résultat du spike S2 (2026-12-24)

**Question** : Ghostscript convertit-il la page composée, carte comprise, en PDF/X-4 CMJN valide et sans perte vectorielle ?

**Verdict** : la conversion fonctionne sous conditions, mais **le critère n'est pas atteint tel qu'écrit**. Les dégradés deviennent des images et la conformité à PDF/X-4 n'est pas établie. La décision tient, avec Ghostscript comme outil, sous réserve de sa licence.

| Mesure (page A3 sans photo, Ghostscript 10.08.1) | Avant | Après |
| --- | --- | --- |
| Tracés remplis ; filets | 126 ; 160 | 126 ; 160 |
| Points de tracé | 71 529 | 71 529 |
| Glyphes | 342 | 342 |
| Dégradés | 1 | 0, remplacé par une image |
| Écarts au contrôle partiel | 17 | 0 |

Polices et transparences sont conservées. Les mélanges transparents changent toutefois de teinte, car ils sont calculés en CMJN et non plus en RVB. Les verts et les bleus vifs perdent beaucoup d'éclat : c'est la limite de l'encre. Le calage reste à 0,0084 mm au plus, pour un seuil de 0,1 mm. Le contrôle partiel est le nôtre : il ne remplace pas un validateur. Aucun validateur PDF/X-4 libre et utilisable n'a été trouvé, et le texte complet de la norme n'a pas été lu.

**Règles** :

- Ghostscript 10.08.1, installé depuis la source officielle avec somme vérifiée. La version 10.02.1 de l'image de rendu ne prend pas en charge PDF/X-4 et ignore sans avertir le profil demandé par l'option habituelle : la remplacer avant de livrer ce profil.
- Avant la conversion, les calques sont déclarés et le noir pur passe sur la seule encre noire. Sinon, le texte noir sort en quatre encres (322 %).
- Après la conversion, le service compare tracés et glyphes, puis relance le contrôle partiel et mesure une mire d'encres. Un code de sortie nul ne prouve rien.
- TrimBox et BleedBox se comptent depuis le haut de la page, comme les cartes ([ADR-11](0011-pdf-map-overlay.md)).
- Les dégradés sont acceptés comme images, ou exclus de ce profil : à trancher avant la tâche 1.16.
- La qualité JPEG est fixée explicitement, car les photos sont recompressées.
- Le profil par défaut est `ISOcoated_v2_bas.ICC` (FOGRA39), sous licence zlib d'après le paquet qui le distribue. L'administrateur peut fournir celui de son imprimeur.

**Non vérifié** :

- **L'avis d'un imprimeur, toujours requis**, et le contrôle par un outil de prépresse.
- La licence AGPL de Ghostscript pour l'usage prévu.
- La préparation limitée au noir pur : l'essai a aussi transposé les gris, ce qui les éclaircit.
- La version 10.08.1 dans l'image de rendu, et le Chromium figé par le dépôt : l'essai en employait un autre.
- Ombres, modes de fusion, tons directs, plusieurs pages, formats au-delà de l'A3, lignes figées d'[ADR-32](0032-frozen-line-breaks.md).

## Contrôle croisé (tâche 1.18)

Le PDF imprimeur porte les mêmes lignes figées que le PDF standard, à 0,005 mm au plus, la boîte de coupe servant d'origine. Sur les pages de référence, le texte noir ne dépose que de l'encre noire. Douze pages tirées d'une graine fixe passent aussi, sans avertissement : un défaut de lecture qui refusait environ une page sur cent n'avait été vu par aucun contrôle, faute de variété.

Les pages sont aussi comparées en image, par carrés de 2 mm : une forme absente, déplacée ou recolorée se voit. L'encre ne rend pas la même couleur, donc un écart est accepté : 20 niveaux sur 255 pour un gris, jusqu'à 84 pour une couleur vive. **Limite** : une forme très pâle qui manque, ou une couleur proche d'une autre, peut passer inaperçue dans ce fichier.

**Toujours non vérifié** : l'avis d'un imprimeur, un outil de prépresse, Acrobat.
