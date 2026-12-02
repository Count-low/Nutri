# Nutri-Local

Application web progressive de suivi nutritionnel personnel. Chaque profil dispose de sa propre base IndexedDB sur son appareil : aucun compte en ligne, aucune synchronisation et aucune base centrale.

## Profils locaux

- Création d'un profil par nom et PIN à 6 chiffres.
- Le premier profil réutilise la base IndexedDB historique `nutrilocal` : les repas et aliments déjà saisis sont conservés.
- Chaque profil suivant dispose d'une base IndexedDB distincte : journal, objectifs, catégories, ingrédients, recettes et statistiques ne se mélangent pas.
- PIN vérifié localement avec PBKDF2-HMAC-SHA256, sel aléatoire et 600 000 itérations. Après 5 tentatives incorrectes, verrouillage temporaire de 30 secondes.
- Le PIN n'est jamais envoyé à GitHub ni stocké en clair.
- Le PIN est un verrouillage d'accès léger à l'interface : les données IndexedDB ne sont pas chiffrées. Une personne ayant un accès technique au navigateur peut inspecter ou modifier le stockage local.
- Les profils sont propres à chaque appareil. Il n'y a pas de synchronisation automatique entre téléphones.

## Journal et bibliothèque nutritionnelle

- Journal quotidien avec navigation par date et heure de consommation.
- Les catégories de repas n'apparaissent dans le journal qu'après le premier aliment enregistré ; les catégories restent personnalisables.
- Création d'ingrédients et de compléments alimentaires avec valeurs nutritionnelles saisies manuellement.
- Base Ciqual 2025 intégrée localement : 3 484 aliments français, dont 3 339 avec une valeur énergétique exploitable. Recherche dès 3 caractères, limitée aux 10 premiers résultats.
- Recherche complémentaire de produits de marque via Open Food Facts. Recherche déclenchée par bouton, pas à chaque frappe.
- Bibliothèques d'ingrédients et de recettes séparées.
- Constructeur de recettes avec suggestions d'ingrédients dès 3 caractères.
- Suppression de la bibliothèque par archivage : les repas déjà enregistrés et les recettes conservent leurs instantanés nutritionnels.
- Calcul des kcal, protéines, glucides, lipides et fibres disponibles pour une portion ou une recette.
- Enregistrement automatique local, export JSON et restauration avec sauvegarde de sécurité.

## Statistiques configurables

- Historique complet du profil actif.
- Axe X : jour, semaine ou mois.
- Période : 7, 30, 90, 180, 365 jours, tout l'historique ou plage personnalisée.
- Axe Y : sélection multiple des calories, protéines, glucides, lipides et fibres.
- Superposition de plusieurs courbes ou affichage en barres.
- Moyenne quotidienne par semaine ou par mois, calculée sur les journées réellement renseignées ; les journées sans saisie ne sont pas transformées en zéro.
- Total par période et tableau de détail.
- Si calories et macronutriments sont affichés ensemble, l'axe gauche est en kcal et l'axe droit en grammes.

## Sources nutritionnelles

- **Anses — Table Ciqual 2025** : référentiel embarqué dans l'application, disponible hors connexion. Référence : Anses, Table de composition nutritionnelle des aliments Ciqual 2025, DOI [10.57745/RDMHWY](https://doi.org/10.57745/RDMHWY). Licence Ouverte / Open Licence 2.0. [Source officielle](https://ciqual.anses.fr/cms/fr/node/19).
- **Open Food Facts** : recherche de produits de marque en ligne. Les données sont collaboratives et peuvent être incomplètes ; vérifier les valeurs sur l'emballage.

## Sauvegardes et limites

Chaque profil doit être sauvegardé séparément. Les exports JSON contiennent les données du profil actif, pas son PIN ni le registre des autres profils. Pour transférer un profil vers un autre appareil : créer le profil localement sur le nouvel appareil, puis restaurer la sauvegarde correspondante. Le PIN doit être défini à nouveau sur ce nouvel appareil.

Les données locales peuvent être perdues lors d'une réinitialisation du navigateur, d'une désinstallation ou de la perte de l'appareil. Conserve régulièrement une sauvegarde à l'extérieur de l'appareil. Sur iPhone, Safari et l'application installée peuvent avoir des stockages distincts.

## Comptes en ligne et synchronisation multi-appareils

Le mode actuellement publié reste local : il n'utilise pas encore Supabase et ne synchronise pas les appareils.

La préparation de l'architecture cloud est suivie dans [docs/COMPTES_EN_LIGNE_SUPABASE.md](../../docs/COMPTES_EN_LIGNE_SUPABASE.md) et dans la migration SQL `supabase/migrations/20261202090000_cloud_accounts.sql`.

Le modèle retenu est une connexion par adresse e-mail et mot de passe, avec pseudonyme indépendant. La migration prépare les tables et les règles RLS, mais elle ne doit pas être considérée comme une authentification ou une synchronisation déjà opérationnelle. Les données IndexedDB existantes doivent être sauvegardées et migrées explicitement avant tout changement de mode de stockage.

## Fonctions restant à développer

Suivi corporel avancé, graphiques longue durée pour le poids et les mesures, scan de codes-barres et affichage détaillé des micronutriments.

## Développement

Node.js 22 ou supérieur.

```bash
npm install
npm run dev
npm run typecheck
npm run build
```

Site publié : https://count-low.github.io/Nutri/
