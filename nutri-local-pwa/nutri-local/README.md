# Nutri-Local

Application web progressive de suivi nutritionnel personnel. Les comptes sont gérés par Supabase Auth ; le pseudonyme est indépendant de l'adresse e-mail. Les données nutritionnelles sont isolées par compte grâce aux politiques Row Level Security (RLS).

## Comptes et synchronisation

- Création de compte avec adresse e-mail, mot de passe et pseudonyme.
- Connexion et déconnexion par compte.
- Confirmation de l'adresse e-mail par lien Supabase.
- Récupération du mot de passe par e-mail.
- Une base IndexedDB locale distincte est utilisée pour chaque compte et chaque appareil.
- Les données personnelles sont enregistrées localement en premier, puis synchronisées vers Supabase lorsqu'une connexion est disponible.
- Les changements provenant d'un autre appareil sont récupérés à l'ouverture, au retour du réseau, au retour sur l'onglet et périodiquement lorsque l'application reste ouverte.
- Les données sont synchronisées pour le profil, les mensurations, les objectifs, les catégories de repas, les ingrédients/recettes et le journal alimentaire.
- Les anciennes bases et profils locaux de test ne sont pas importés ni supprimés par le passage aux comptes en ligne.
- Une session déjà ouverte peut continuer à utiliser les données locales hors connexion. Un premier accès sur un nouvel appareil nécessite une connexion Internet.

La synchronisation actuelle utilise une résolution des conflits au niveau de chaque enregistrement, fondée sur les horodatages disponibles (la version la plus récente prévaut). Elle n'est pas une synchronisation temps réel par WebSocket. En cas de conflit simultané sur le même enregistrement, il peut être nécessaire de vérifier les valeurs.

## Configuration de développement

Créer un fichier `.env.local` dans ce dossier à partir de `.env.example`, puis renseigner :

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=YOUR_SUPABASE_PUBLISHABLE_KEY
```

La clé publishable est une clé publique client. Ne jamais placer une clé `sb_secret_` ou `service_role` dans une variable `VITE_*`, le frontend ou le dépôt.

Les paramètres d'authentification et la migration SQL sont documentés dans [docs/COMPTES_EN_LIGNE_SUPABASE.md](../../docs/COMPTES_EN_LIGNE_SUPABASE.md). Pour les inscriptions destinées au public, configure un serveur SMTP personnalisé dans Supabase : le service e-mail de test intégré est limité.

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
- Enregistrement automatique local, export JSON et restauration avec sauvegarde de sécurité. L'export est une copie indépendante à conserver hors de l'appareil.

## Statistiques configurables

- Historique complet du compte actif.
- Axe X : jour, semaine ou mois.
- Période : 7, 30, 90, 180, 365 jours, tout l'historique ou plage personnalisée.
- Axe Y : sélection multiple des calories, protéines, glucides, lipides et fibres.
- Superposition de plusieurs courbes ou affichage en barres.
- Moyenne quotidienne par semaine ou par mois, calculée sur les journées réellement renseignées ; les journées sans saisie ne sont pas transformées en zéro.
- Total par période et tableau de détail.
- Si calories et macronutriments sont affichés ensemble, l'axe gauche est en kcal et l'axe droit en grammes.

## Sécurité et limites à ce stade

- Les mots de passe sont gérés par Supabase Auth et ne sont pas enregistrés dans la table nutritionnelle.
- Les règles RLS isolent les données de chaque utilisateur dans la base cloud.
- Le stockage local IndexedDB n'est pas chiffré au repos. Sur un appareil partagé, déconnecte-toi et protège la session du navigateur.
- La table `nutri_admins` est une liste d'autorisation préparatoire. L'interface administrateur et les fonctions serveur de gestion de comptes (déblocage, changement d'identifiants, suppression) ne sont pas encore développées.
- Le pseudonyme peut être modifié dans Réglages, indépendamment de l'adresse e-mail.
- Les exports JSON et les copies locales ne remplacent pas une stratégie de sauvegarde serveur.

## Sources nutritionnelles

- **Anses — Table Ciqual 2025** : référentiel embarqué dans l'application, disponible hors connexion. Référence : Anses, Table de composition nutritionnelle des aliments Ciqual 2025, DOI [10.57745/RDMHWY](https://doi.org/10.57745/RDMHWY). Licence Ouverte / Open Licence 2.0. [Source officielle](https://ciqual.anses.fr/cms/fr/node/19).
- **Open Food Facts** : recherche de produits de marque en ligne. Les données sont collaboratives et peuvent être incomplètes ; vérifier les valeurs sur l'emballage.

## Développement

Node.js 22 ou supérieur.

```bash
npm install
npm run dev
npm run typecheck
npm run build
```

Site publié : https://count-low.github.io/Nutri/
