# Comptes en ligne Nutri-Local — configuration et état

## Choix de connexion

- Connexion : adresse e-mail + mot de passe.
- Adresse e-mail : sert à la connexion et à la récupération.
- Pseudonyme : indépendant de l'adresse e-mail et affiché dans l'application.
- Les mots de passe sont gérés par Supabase Auth ; Nutri-Local ne les stocke pas dans ses propres tables.

## Déjà en place

- Écran de création de compte, connexion et déconnexion.
- Confirmation de l'adresse e-mail et récupération du mot de passe par lien.
- Création automatique d'une ligne de profil via le déclencheur SQL.
- Modification du pseudonyme depuis les réglages, sans modifier l'adresse e-mail de connexion.
- Base locale IndexedDB distincte pour chaque UUID de compte, sur chaque appareil.
- Synchronisation cloud des profils, objectifs, catégories, ingrédients/recettes, repas et mesures.
- Récupération des données cloud à l'ouverture et synchronisation lors des écritures locales, du retour du réseau, du focus et périodiquement si l'application reste ouverte.
- Stockage local prioritaire : les écritures restent possibles hors connexion pour un compte déjà ouvert sur cet appareil.

## Architecture de données et sécurité

La migration `supabase/migrations/20261202090000_cloud_accounts.sql` crée :

- `public.profiles` : pseudonyme et métadonnées non sensibles du compte.
- `public.nutri_user_data` : enregistrements JSONB associés à `auth.uid()`, afin de préserver les structures de lignes existantes lors de la synchronisation.
- `public.nutri_admins` : liste d'autorisation administrateur, modifiable uniquement depuis un canal de confiance côté Supabase.

Les politiques RLS isolent les données de chaque compte. La clé publishable est destinée au client. Une clé `sb_secret_` ou `service_role` ne doit jamais se trouver dans le frontend, le dépôt ou une variable `VITE_*`.

La synchronisation est périodique et fondée sur les horodatages des enregistrements ; ce n'est pas un flux temps réel par WebSocket. Les écritures locales sont prioritaires en cas d'absence de réseau. Les conflits simultanés sur le même enregistrement doivent encore faire l'objet de tests multi-appareils.

## Configuration Supabase effectuée

1. Projet Supabase : `hvrfbyxslwyvtjxfibvw`.
2. Migration SQL exécutée dans le SQL Editor.
3. Site URL et Redirect URL : `https://count-low.github.io/Nutri/`.
4. Fournisseur Email activé.
5. Confirmation des adresses e-mail activée.
6. Variables GitHub Actions `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY` renseignées dans Repository variables.

## À compléter avant une ouverture publique

1. Configurer un SMTP personnalisé dans Supabase. Le service e-mail de test intégré est limité et n'est pas adapté à des inscriptions publiques à grande échelle.
2. Tester en pratique deux comptes distincts et plusieurs appareils : inscription, confirmation, connexion, création d'un aliment, ajout au journal, synchronisation dans les deux sens, fonctionnement hors ligne et reprise réseau.
3. Tester la confidentialité RLS en vérifiant qu'un compte ne peut jamais lire les données d'un autre.
4. Mettre en place les fonctions serveur sécurisées et l'interface administrateur. La table `nutri_admins` seule ne constitue pas un espace administrateur fonctionnel.
6. Définir une procédure de sauvegarde et de restauration des données cloud.

## Données locales de test

Les anciens profils locaux IndexedDB ne sont ni importés ni supprimés. Le mode compte utilise une base locale séparée nommée à partir de l'UUID Supabase. Aucune migration automatique des données de test n'est lancée.
