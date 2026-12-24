# ADR-11 · Cartes incrustées par superposition PDF

- **Statut** : acceptée, en écart avec la recommandation initiale (SVG par défaut, arbitré par une expérience).
- **Contexte** : les cartes doivent être aussi fidèles que possible au rendu ArcGIS dès la première version.
- **Décision** : le service d'impression fournit chaque carte en PDF (`MAP_ONLY`), aux dimensions et à l'échelle du cadre ; elle est placée comme objet vectoriel dans le PDF de la page.
- **Conséquences** :
  - Trois couches se superposent : la page sans carte, les cartes, puis ce qui les recouvre (légende flottante, annotations) sur fond transparent.
  - Le PNG est tiré du PDF final. L'export SVG redemande la carte en SVG.
  - La conversion PDF/X d'[ADR-05](0005-print-shop-profile.md) vient après la superposition.
  - Le spike S1 mesure le calage à 0,1 mm et contrôle les polices des étiquettes.
  - Le profil accessible d'[ADR-50](0050-accessible-pdf-profile.md) et le profil archive d'[ADR-51](0051-archival-format.md) n'utilisent pas cette superposition.
- **Écartées** : SVG intégré à la page par défaut ; image à 300 dpi.
