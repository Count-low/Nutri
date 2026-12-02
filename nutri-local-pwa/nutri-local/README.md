# Nutri-Local

Application web progressive de suivi nutritionnel personnel. Les données de chaque installation restent dans IndexedDB sur l'appareil : aucun compte, aucune synchronisation et aucune base de données centrale.

## Fonctionnalités déjà disponibles

- Journal quotidien avec navigation par date.
- Heure de consommation pour chaque aliment ou recette.
- Catégories de repas prédéfinies et personnalisables.
- Création d'ingrédients avec valeurs nutritionnelles pour 100 g.
- Constructeur de recettes : ajout de plusieurs ingrédients et quantités, calcul automatique du poids et des macros pour 100 g.
- Ajout d'une portion en grammes au journal, avec instantané nutritionnel conservé dans l'historique.
- Totaux journaliers kcal, protéines, glucides et lipides.
- Définition d'objectifs à partir d'une date et tableau d'historique sur 7 jours renseignés.
- Export et restauration JSON avec sauvegarde de sécurité.

## Limites de cette première version fonctionnelle

- La base officielle CIQUAL 2025 n'est pas encore intégrée : les ingrédients doivent être créés avec les valeurs nutritionnelles de leur emballage ou d'une fiche de référence fiable.
- La recherche Open Food Facts, le suivi corporel, les graphiques longue durée et les analyses avancées restent à développer.
- Le référentiel nutritionnel complet et les fonctions suivantes seront ajoutés par étapes ; aucune valeur alimentaire n'est inventée par l'application.

## Données et sauvegardes

Chaque installation conserve ses propres données dans IndexedDB. Les données ne sont ni envoyées à GitHub, ni partagées entre utilisateurs ou appareils. Une mise à jour de l'application ne doit pas écraser le journal. L'export JSON permet un transfert manuel entre appareils.

**Important :** les données locales peuvent être perdues lors d'une réinitialisation du navigateur, d'une désinstallation ou de la perte de l'appareil. Conserve régulièrement une sauvegarde à l'extérieur de l'appareil.

## Développement

Node.js 22 ou supérieur.

```bash
npm install
npm run dev
npm run typecheck
npm run build
```

Site publié : https://count-low.github.io/Nutri/
