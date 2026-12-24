# ADR-05 · Profil imprimeur PDF/X-4 dès la phase 1

- **Statut** : acceptée, en écart avec la recommandation initiale (attendre un besoin confirmé).
- **Contexte** : pouvoir confier un export à un imprimeur professionnel est un atout majeur du produit.
- **Décision** : la phase 1 livre un profil « Imprimeur » : PDF/X-4 en CMJN avec profil ICC, 3 mm de fonds perdus et traits de coupe.
- **Conséquences** :
  - Chromium ne sort que du RVB : le PDF terminé est converti en dernière étape.
  - Le spike S2 choisit l'outil : Ghostscript (AGPL, licence à valider pour l'usage prévu) ou un outil commercial.
  - ISO Coated v2 / FOGRA39 est le profil par défaut ; celui de l'imprimeur peut le remplacer.
  - Le noir des textes est contrôlé. La sortie de phase 1 exige un fichier accepté par un imprimeur.
- **Écartées** : option livrée plus tard ; pas de profil imprimeur.
