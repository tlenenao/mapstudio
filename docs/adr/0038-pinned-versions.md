# ADR-38 · Versions figées en phase 0

- **Statut** : acceptée, prise par défaut.
- **Contexte** : les versions à employer restaient implicites.
- **Décision** : la phase 0 fige dans le dépôt les dernières versions stables de `@arcgis/core`, de PostgreSQL et de Playwright (donc de Chromium), ainsi que la version LTS active de Node.
- **Conséquences** : les spikes S5 et S6 et le contrôle nocturne vérifient l'accord du SDK avec un Portal 11.5 ; une montée de version repasse le corpus de WebMaps, les captures et les jeux d'évaluation.
