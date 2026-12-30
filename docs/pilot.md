# Pilote

Le pilote dit si des personnes dont ce n'est pas le métier publient une infographie juste, seules, en quelques minutes. Il ne mesure pas les personnes.

## Avant de commencer

- [ ] Les essais de [`real-portal.md`](real-portal.md) sont faits, sans échec dans « Session », « Données et cartes » et « Impression ».
- [ ] Une sauvegarde a été restaurée pour de bon, fichiers compris : [« Essai de chaque trimestre »](../deploy/README.md#essai-de-chaque-trimestre).
- [ ] Le catalogue contient au moins cinq indicateurs publiés, relus par la personne qui répond des données. **Aucun n'a de seuil de protection** tant que le [guide d'installation](../deploy/README.md#catalogue) le demande.
- [ ] Une personne répond aux questions, une autre peut arrêter le service. Les auteurs ont leurs deux adresses.
- [ ] Les auteurs savent ce qui est relevé (ci-dessous), par qui, et qu'ils peuvent s'arrêter à tout moment sans donner de raison.

## Qui, et combien de temps

De 5 à 10 auteurs, pendant 4 à 6 semaines : au moins deux qui n'ont jamais fait de carte, au moins un qui navigue au clavier ou avec un lecteur d'écran si c'est possible, et une personne qui ne fait que lire.

| Semaine | Ce qui se passe |
| --- | --- |
| 1 | Une séance de 45 minutes par auteur. Sans démonstration : une demande réelle, et l'observateur se tait |
| 2 à 4 | Chacun travaille sur ses propres sujets. Un point de 15 minutes par semaine |
| 5 | Le questionnaire, puis un entretien de 20 minutes |
| 6 | Bilan et décision. Peut être avancé à la semaine 5 avec cinq auteurs |

## Ce qu'on relève

À la main, dans un tableau interne. Rien d'automatique n'est ajouté pour le pilote. Le service compte déjà, sans nommer personne, les durées et les échecs ([« Mesures anonymes »](../deploy/README.md#mesures-anonymes)) : le dire aux auteurs, et s'en servir au bilan. Son journal d'audit, lui, garde qui a exporté, partagé ou supprimé définitivement, pendant 12 mois : le dire aussi. Désigner chaque auteur par un numéro ; effacer la correspondance à la fin.

| Relevé | Comment | Repère |
| --- | --- | --- |
| Durée jusqu'à la première infographie publiée | Séance 1, de la connexion au fichier exporté et jugé diffusable par l'auteur | Moins de 15 minutes, pour la moitié des auteurs au moins |
| Abandons | Une infographie commencée et laissée : à quelle étape, et pourquoi | Aucun pour une raison que l'écran n'explique pas |
| Blocages | Ce que l'auteur cherchait, ce qu'il a vu, ce qui l'a débloqué | Aucun qui revienne chez trois auteurs |
| Exports refusés | Le message exact, et si l'auteur a su quoi faire | L'auteur s'en sort seul |
| Chiffres faux ou trompeurs | Comparer un chiffre par infographie à la source | **Aucun** : un seul arrête le pilote |
| Travail perdu | Ce qui a disparu, et l'heure | **Aucun** |

Les repères sont des propositions : les confirmer avant la première séance, et ne plus les changer ensuite. Ne relever ni le contenu des infographies, ni le temps passé par une personne nommée.

Pour chaque blocage, noter :

```text
Auteur n° …   Date et heure :            Navigateur :
Je voulais :
J'ai vu (message exact) :
J'ai fait ensuite :
Bloquant / gênant / détail
```

Ne pas joindre de capture qui montre des données protégées, ni d'adresse qui contient `code=` ou `token`.

## Questionnaire

De 1 (pas du tout) à 5 (tout à fait) :

1. J'ai su par où commencer.
2. J'ai trouvé les données que je cherchais.
3. Je fais confiance aux chiffres de ma page.
4. Je sais d'où viennent ces chiffres et de quand ils datent.
5. La page est assez belle pour être diffusée telle quelle.
6. Quand quelque chose n'a pas marché, j'ai compris quoi faire.
7. Je n'ai jamais craint de perdre mon travail.
8. J'irais plus vite avec MapStudio qu'avec mon outil actuel.

En quelques mots :

9. Qu'est-ce qui vous a fait perdre le plus de temps ?
10. Qu'avez-vous dû finir dans un autre outil ?
11. Qu'est-ce qui vous empêcherait de l'utiliser la semaine prochaine ?
12. Si une seule chose devait changer, laquelle ?

## Arrêter

**Tout de suite**, si un chiffre faux a été diffusé, si une personne voit des données auxquelles elle n'a pas droit, ou si du travail est perdu :

1. Couper l'accès, sans rien effacer :

   ```sh
   docker compose -f deploy/compose.yaml stop server
   ```

2. Garder le journal, puis sauvegarder :

   ```sh
   docker compose -f deploy/compose.yaml logs server > journal-pilote.txt
   mkdir -p /sauvegardes/mapstudio/pilote && sh deploy/backup.sh /sauvegardes/mapstudio/pilote
   ```

3. Prévenir les auteurs, et dire quelles infographies diffusées sont concernées.
4. Reprendre par `docker compose -f deploy/compose.yaml start server`, une fois la cause corrigée et essayée.

**À la fin** : chaque auteur exporte ce qu'il veut garder. Si MapStudio ne continue pas, arrêter la composition, retirer l'application du Portal, puis effacer la base et ses sauvegardes à la date annoncée aux auteurs.

## Décider

| Décision | Quand |
| --- | --- |
| Continuer | Les repères sont atteints, et la moyenne des questions 3, 6 et 7 est de 4 ou plus |
| Corriger, puis deux semaines de plus | Un repère manqué, avec une cause connue |
| Arrêter | Un chiffre faux dont la cause n'est pas comprise, ou moins de la moitié des auteurs veulent continuer |

Écrire dans le bilan ce qui n'a pas été essayé. Il est rempli par des personnes : un programme n'y déclare rien.
