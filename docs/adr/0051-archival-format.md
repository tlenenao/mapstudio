# ADR-51 · Éditions figées en PDF/A-2u

- **Statut** : acceptée ; spike S7 : conforme selon veraPDF.
- **Contexte** : il fallait fixer le format et la durée de conservation des éditions figées.
- **Décision** : toute édition figée est enregistrée en PDF/A-2u balisé et gardée sans limite de temps.
- **Conséquences** : ce format part du profil d'[ADR-50](0050-accessible-pdf-profile.md), auquel s'ajoutent les métadonnées XMP et un profil de sortie sRVB ; le spike S7 le contrôle avec un validateur.

## Résultat du spike S7 (2026-12-24)

**Question** : le même fichier peut-il être valide en PDF/A-2u et en PDF/UA-1 ?

**Verdict** : oui, **selon veraPDF 1.30.4**. La sortie brute échoue à 3 règles PDF/A-2u ; après post-traitement, à aucune (seuil : 0).

**Règles** :

- Le post-traitement ajoute les métadonnées XMP avec les deux identifiants et le schéma d'extension de PDF/UA, une intention de sortie sRVB et un identifiant de fichier. Le profil sRVB essayé est sous licence CC0 d'après le paquet qui le distribue.
- Transparences et dégradés sont acceptés par veraPDF.
- Un caractère absent des polices rend le fichier non conforme : il est détecté avant l'export.
- Chaque édition figée est contrôlée avant d'être enregistrée ; l'outil à employer hors CI reste à choisir. La CI validera les deux normes avec l'image officielle de veraPDF, épinglée et sans réseau. Elle exigera un code de sortie nul, le nombre de fichiers attendu et un rapport conforme pour chaque norme.

**Non vérifié** : mêmes limites que pour [ADR-50](0050-accessible-pdf-profile.md). veraPDF n'a pas détecté un profil au nombre de composantes faux : le profil livré est donc figé et contrôlé à part.
