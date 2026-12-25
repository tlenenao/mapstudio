# ADR-32 · Coupures de ligne figées

- **Statut** : acceptée, amendée par [ADR-68](0068-line-breaks-without-browser.md) (calcul sans navigateur ouvert) ; spike S4 : seuil tenu avec un figement étendu.
- **Contexte** : un texte doit se couper au même endroit à l'écran et dans le PDF.
- **Décision** : le navigateur détermine les lignes et la césure française (par motifs) avec les polices de la charte. Le document calculé les conserve, et Chromium les affiche telles quelles côté serveur.
- **Conséquences** : écran et PDF portent exactement le même texte ; aucune mesure n'a lieu avant le chargement des polices ; le spike S4 vérifie la fidélité.
- **Écartées** : calcul par le serveur ; moteur de texte en WebAssembly.

## Résultat du spike S4 (2026-12-24)

**Question** : le Chromium du conteneur reproduit-il les lignes figées par le navigateur, avec des blocs placés à moins de 0,5 mm ?

**Verdict** : les lignes, oui. La position, **seulement avec un figement étendu**, ajouté après l'échec des méthodes simples. Comparaison d'Edge et Chrome 159 sous Windows, à 100, 125 et 150 %, avec le PDF du Chromium 161 du conteneur.

| Écart maximal | Mesure | Seuil |
| --- | --- | --- |
| Lignes différentes, toutes méthodes | 0 sur 4 870 | 0 |
| Position, figement simple | 2,53 mm | 0,5 mm |
| Position, figement étendu | 0,30 mm | 0,5 mm |
| Fin de ligne, figement étendu, réglages par défaut | 5,45 mm | 0,5 mm (critère ajouté) |
| Fin de ligne, figement étendu et `geometricPrecision` | 0,087 mm | 0,5 mm (critère ajouté) |

**Règles** :

- Le document calculé garde pour chaque ligne son texte, sa position, sa largeur, sa ligne de base et l'espacement de ses mots, et pour chaque bloc sa hauteur.
- Le texte est rendu partout avec `text-rendering: geometricPrecision`. Le service de rendu lance aussi Chromium avec `--font-render-hinting=none` : l'un des deux suffit dans ces mesures, les deux protègent d'un oubli.
- Un texte inchangé n'est jamais recoupé. Recalculés avec ce réglage, 0,6 à 0,9 % des paragraphes changent avec le zoom d'Edge, et 0,8 à 1,8 % entre Edge et le conteneur.
- Un caractère absent de la police est signalé avant l'export : la police de secours diffère selon le système. Les trois blocs d'essai concernés, comptés à part, ont une fin de ligne écartée de 2,12 mm.
- Le contrôle de fidélité vérifie aussi les fins de ligne, seules à révéler une police remplacée.

Quand aucun navigateur n'est ouvert, [ADR-68](0068-line-breaks-without-browser.md) s'applique.

**Non vérifié** : poste Windows 11 réel (l'essai a tourné sur un Windows Server hébergé) ; avant-dernières versions d'Edge et de Chrome ; polices de la charte, italique, chiffres tabulaires ; césure par motifs, les césures d'essai étant écrites à la main ; texte des graphiques, cartes et tableaux ; balisage du PDF et conversion PDF/X-4 d'un document figé ; image de rendu complète.

## Contrôle croisé (tâche 1.18)

Un même document est exporté en PDF standard, accessible et imprimeur : quatre pages de référence et douze pages tirées d'une graine fixe, à chaque passage de la CI. Les lignes figées portent le même texte dans les trois fichiers. Chacune est à moins de 0,5 mm du document et à 0,1 mm au plus du PDF standard ; écart mesuré : 0,005 mm au plus pour l'imprimeur, 0,000 mm pour l'accessible.

Chromium cale chaque texte sur un pixel entier : un format décalé d'un nombre non entier de pixels déplace les textes de 0,212 mm. Le format se déplace donc par une transformation.

**Toujours non vérifié** : poste Windows 11 réel, lecture dans Acrobat.
