# Nutri-Local

Application web progressive de suivi nutritionnel personnel. Les données de chaque installation restent dans IndexedDB sur l'appareil : aucun compte, aucune synchronisation et aucune base de données centrale.

## Fonctionnalités disponibles

- Journal quotidien avec navigation par date et heure de consommation.
- Les catégories de repas n'apparaissent dans le journal qu'après le premier aliment enregistré ; les catégories restent personnalisables.
- Création d'ingrédients et de compléments alimentaires avec valeurs nutritionnelles saisies manuellement.
- Base Ciqual 2025 intégrée localement : 3 484 aliments français, dont 3 339 avec une valeur énergétique exploitable. Recherche dès 3 caractères, limitée aux 10 premiers résultats.
- Recherche complémentaire de produits de marque via Open Food Facts. Recherche déclenchée par bouton (pas à chaque frappe) pour respecter les limites de l'API.
- Bibliothèques d'ingrédients et de recettes séparées. Recherche d'ingrédients par suggestions dès 3 caractères dans le constructeur de recettes.
- Suppression de la bibliothèque par archivage : les repas déjà enregistrés et les recettes conservent leurs instantanés nutritionnels.
- Calcul des kcal, protéines, glucides, lipides et fibres disponibles pour une portion ou une recette.
- Objectifs datés, historique journalier et tableaux sur les 7 derniers jours.
- Enregistrement automatique local, export JSON et restauration avec sauvegarde de sécurité.

## Sources nutritionnelles

- **Anses — Table Ciqual 2025** : 3 484 aliments et 74 constituants dans la source complète. Nutri-Local embarque les valeurs d'énergie, protéines, glucides, lipides, fibres, sucres, acides gras saturés, sel, calcium, fer et sodium utiles à cette version. Les valeurs absentes dans la source restent inconnues : elles ne sont pas estimées.
  Référence : Anses, Table de composition nutritionnelle des aliments Ciqual 2025, DOI [10.57745/RDMHWY](https://doi.org/10.57745/RDMHWY). Licence Ouverte / Open Licence 2.0. [Source officielle](https://ciqual.anses.fr/cms/fr/node/19).
- **Open Food Facts** : recherche de produits de marque en ligne. Les données sont collaboratives et peuvent être incomplètes ; vérifier les valeurs sur l'emballage. La recherche plein texte utilise le point d'accès historique `/cgi/search.pl`, car le point d'accès de recherche v2 ne prend pas en charge les termes en texte libre. Les requêtes sont explicites, mises en cache en mémoire et espacées pour respecter les limites annoncées par Open Food Facts.

## Données et sauvegardes

Chaque installation conserve ses propres données dans IndexedDB. Les données personnelles ne sont ni envoyées à GitHub, ni partagées entre utilisateurs ou appareils. La base Ciqual est un référentiel public embarqué dans l'application ; les aliments et recettes personnels restent sur l'appareil.

**Important :** les données locales peuvent être perdues lors d'une réinitialisation du navigateur, d'une désinstallation ou de la perte de l'appareil. Conserve régulièrement une sauvegarde à l'extérieur de l'appareil. Sur iPhone, Safari et l'application installée peuvent avoir des stockages distincts.

## Fonctions restant à développer

Suivi corporel avancé, graphiques longue durée, scan de codes-barres, affichage détaillé des micronutriments et analyses avancées.

## Développement

Node.js 22 ou supérieur.

```bash
npm install
npm run dev
npm run typecheck
npm run build
```

Site publié : https://count-low.github.io/Nutri/
