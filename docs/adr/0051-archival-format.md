# ADR-51 · Éditions figées en PDF/A-2u

- **Statut** : acceptée.
- **Contexte** : il fallait fixer le format et la durée de conservation des éditions figées.
- **Décision** : toute édition figée est enregistrée en PDF/A-2u balisé et gardée sans limite de temps.
- **Conséquences** : ce format part du profil d'[ADR-50](0050-accessible-pdf-profile.md), auquel s'ajoutent les métadonnées XMP et un profil de sortie sRVB ; le spike S7 le contrôle avec un validateur.
