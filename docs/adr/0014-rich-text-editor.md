# ADR-14 · Texte riche avec TipTap

- **Statut** : acceptée.
- **Contexte** : titres, paragraphes et encadrés demandent un texte riche qui ne sorte pas des styles de la charte.
- **Décision** : TipTap (ProseMirror) édite ces textes, avec un schéma réduit aux styles autorisés.
- **Conséquences** : seules les extensions libres sont employées ; le contenu vit en JSON dans la définition.
- **Écartées** : Lexical ; éditeur écrit sur mesure.
