# ADR-50 · Profil PDF accessible distinct

- **Statut** : acceptée.
- **Contexte** : il fallait décider comment produire un PDF accessible, à côté des profils destinés à l'impression.
- **Décision** : un profil à part produit un PDF balisé où les cartes sont des figures SVG avec texte alternatif, sans superposition ni PDF/X.
- **Conséquences** : l'ordre de lecture vient du gabarit ; le spike S7 vérifie le balisage avec un validateur PDF/UA.
