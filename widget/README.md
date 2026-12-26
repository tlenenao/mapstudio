# Widget d'entrée pour Experience Builder

`mapstudio-entry` est un bouton « Créer une infographie » pour ArcGIS Experience Builder 1.17. Il ouvre MapStudio dans un nouvel onglet, à l'[adresse d'entrée](../docs/entry-url.md) qui nomme la couche, l'entité et, si on le demande, le filtre de l'application. Il n'interroge ni MapStudio ni le Portal et ne transmet ni jeton ni identité : MapStudio demande sa propre connexion.

> **Non essayé.** Personne n'a encore installé ce widget dans Experience Builder. Les modules `jimu-*` ne sont pas publiés sur npm : la CI ne construit pas ce dossier et ne vérifie pas les types des fichiers `.tsx`. Seul `entry-url.ts`, qui porte toute la logique, est couvert par les tests (`packages/core/src/entry/widget.test.ts`). Les types de tous les fichiers ont été vérifiés une fois, à la main, contre ceux d'Experience Builder 1.17.

```text
widget/mapstudio-entry/
├── manifest.json, config.json, icon.svg
└── src/
    ├── config.ts
    ├── runtime/   widget.tsx (le bouton), entry-url.ts (la logique), translations/
    └── setting/   setting.tsx (les réglages), translations/
```

## Installer

1. Vérifier la version d'Experience Builder qui servira l'application : le widget vise la 1.17, et celle qu'intègre un Portal peut être plus ancienne.
2. Copier `mapstudio-entry` dans `client/your-extensions/widgets/` d'Experience Builder Developer Edition, sans changer son nom.
3. Dans `client/`, relancer `npm start` : un nouveau widget n'est vu qu'au démarrage.
4. Ajouter « Créer une infographie » à une application, puis le régler.

## Régler

| Réglage | Valeur |
| --- | --- |
| Adresse de MapStudio | En `https://` ; `http://` n'est admis que pour `localhost`. Sinon, le bouton est inactif et le motif s'affiche |
| Texte du bouton | Facultatif |
| Données | Une couche d'entités ; facultatif |
| Champ du code de l'entité, niveau de zonage | Le champ qui porte le code, et l'identifiant du niveau dans MapStudio |
| Transmettre le filtre | Non par défaut. À n'activer que si aucune valeur ne désigne une personne : une adresse reste dans l'historique et dans des journaux |

## Ce qui est transmis

- **La couche** choisie, si son adresse finit par `FeatureServer` ou `MapServer` et un numéro.
- **L'entité** de l'enregistrement sélectionné, s'il y en a exactement un.
- **Le filtre** en cours, si le réglage le demande et s'il ne contient que des conditions `=`, `IN` ou `BETWEEN` entre deux nombres, réunies par `AND`. Sinon il est laissé **en entier**, et l'adresse le signale pour que MapStudio puisse le dire. C'est le cas des dates, de `OR`, des comparaisons sans tenir compte des majuscules, et des filtres par zone ou par période.

## À essayer après l'installation

- [ ] Le bouton ouvre un onglet, sans réglage de données puis avec
- [ ] Un enregistrement sélectionné : `level` et `code` sont dans l'adresse ; deux : ils n'y sont plus
- [ ] « Transmettre le filtre » éteint, une couche filtrée donne `filter=` sans valeur ; allumé, un filtre simple est dans l'adresse ; un filtre de date donne `filter=` sans valeur
- [ ] Les réglages gardent leurs valeurs après un rechargement du Builder
