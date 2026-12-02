CORRECTION DU DEPLOIEMENT GITHUB PAGES — DEPOT Count-low/Nutri

Cette archive est à extraire puis à fusionner avec le contenu existant du dépôt GitHub.
Elle contient :
- .github/workflows/deploy.yml à placer à la RACINE du dépôt ;
- nutri-local-pwa/nutri-local/ : projet complet corrigé.

Corrections apportées :
- chemin Vite défini sur /Nutri/ ;
- URLs de l'icône Apple, du favicon et du point d'entrée compatibles avec le sous-chemin GitHub Pages ;
- workflow GitHub Actions placé à la racine du dépôt et configuré pour construire depuis nutri-local-pwa/nutri-local ;
- artifact GitHub Pages publié depuis nutri-local-pwa/nutri-local/dist.

Ne pas téléverser ce fichier ZIP lui-même sur GitHub comme substitut au projet.
Ne pas supprimer les autres fichiers déjà présents à la racine du dépôt.
Le workflow attend une branche appelée main.

URL attendue après déploiement : https://count-low.github.io/Nutri/
