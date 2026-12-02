# Préparer les comptes en ligne Nutri-Local

## Choix de connexion

- Connexion : adresse e-mail + mot de passe.
- Adresse e-mail : sert à la connexion et à la récupération.
- Pseudonyme : indépendant de l'adresse e-mail, affiché dans l'application et modifiable séparément.
- Les mots de passe sont gérés par Supabase Auth ; Nutri-Local ne les stocke pas dans ses propres tables.

## Architecture de données

La migration `supabase/migrations/20261202090000_cloud_accounts.sql` crée :

- `public.profiles` : pseudonyme et métadonnées non sensibles du compte.
- `public.nutri_user_data` : enregistrements JSONB associés à `auth.uid()`, afin de préserver les structures de lignes existantes lors de la future synchronisation.
- `public.nutri_admins` : liste d'autorisation administrateur, modifiable uniquement depuis un canal de confiance côté Supabase.

Les politiques RLS isolent les données de chaque compte. La liste blanche des collections synchronisables exclut volontairement les sauvegardes locales de sécurité. Le contenu nutritionnel ne sera pas exposé à l'espace d'administration par défaut.

## Mise en service à compléter

1. Créer un projet Supabase.
2. Exécuter le SQL de la migration dans le SQL Editor Supabase.
3. Dans Authentication > URL Configuration, définir le Site URL sur `https://count-low.github.io/Nutri/` et ajouter cette URL aux Redirect URLs.
4. Activer la confirmation d'adresse e-mail.
5. Configurer un SMTP personnalisé avant d'ouvrir l'inscription au public. Le service e-mail intégré à Supabase est prévu pour les essais et limité en débit.
6. Récupérer le Project URL et la Publishable key. Définir `VITE_SUPABASE_URL` et `VITE_SUPABASE_PUBLISHABLE_KEY` pour la compilation. La clé publishable est destinée au client ; une clé secrète/service-role ne doit jamais être dans le frontend, le dépôt ou les variables `VITE_*`.
7. Après création du premier compte administrateur, ajouter son UUID à `public.nutri_admins` depuis le SQL Editor. Ne jamais permettre à un client d'écrire dans cette table.

## Migration des données locales

La synchronisation n'est pas activée par cette migration seule. Avant de basculer l'application :
- exporter une sauvegarde JSON de chaque profil local ;
- implémenter l'import vers le compte authentifié avec vérification des doublons ;
- tester la restauration, les conflits multi-appareils et l'isolation RLS avec deux comptes distincts ;
- conserver le stockage local jusqu'à confirmation que les données du cloud sont complètes.

Ne pas supprimer les bases IndexedDB historiques lors de la migration.
