# ADR-01 · Front autonome, SDK cantonné à la carte

- **Statut** : acceptée, amendée par [ADR-78](0078-browser-components-first.md) (base des composants accessibles).
- **Contexte** : le moteur de composition doit rester maîtrisé et servir à la fois l'aperçu et l'export, sans dépendre du rythme du SDK ni d'Experience Builder.
- **Décision** : MapStudio est une application React indépendante. `@arcgis/core` n'entre que dans l'adaptateur carte, ArcGIS REST JS que dans les paquets de données et d'authentification. Pas de Calcite, de composants web ArcGIS ni d'application Experience Builder.
- **Conséquences** : les composants accessibles sont construits sur React Aria ; le lint fait respecter la frontière ; un petit widget d'entrée est le seul code Experience Builder à maintenir.
- **Écartées** : application Experience Builder ; application autonome bâtie sur Calcite et les composants du SDK.
