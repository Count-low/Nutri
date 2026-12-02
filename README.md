# Nutri-Local

Application web progressive (PWA) de suivi nutritionnel personnel avec comptes Supabase, stockage local hors ligne et synchronisation multi-appareils.

Le code de l'application se trouve dans `nutri-local-pwa/nutri-local/`.

## Fonctionnement

- Connexion par adresse e-mail et mot de passe, avec pseudonyme indépendant.
- Données nutritionnelles isolées par compte et synchronisées entre appareils.
- Enregistrement local prioritaire pour continuer à utiliser l'application hors connexion.
- Référentiel Ciqual 2025 embarqué et recherche Open Food Facts en ligne.
- Export JSON pour disposer d'une sauvegarde indépendante.

La gestion administrateur des comptes et la modification du pseudonyme depuis l'interface ne sont pas encore disponibles. Les détails et limites figurent dans [le README de l'application](nutri-local-pwa/nutri-local/README.md).

## Développement

```bash
cd nutri-local-pwa/nutri-local
npm install
npm run build
```

## Publication

Le workflow `.github/workflows/deploy.yml` construit l'application et publie le contenu de `nutri-local-pwa/nutri-local/dist` sur GitHub Pages.

Site : https://count-low.github.io/Nutri/
