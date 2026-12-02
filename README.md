# Nutri-Local

Application web progressive (PWA) de suivi nutritionnel avec stockage local sur l'appareil.

Le code de l'application se trouve dans `nutri-local-pwa/nutri-local/`.

## Développement

```bash
cd nutri-local-pwa/nutri-local
npm ci
npm test
npm run build
```

## Publication

Le workflow `.github/workflows/deploy.yml` construit l'application et publie le contenu de `nutri-local-pwa/nutri-local/dist` sur GitHub Pages.

Site attendu : https://count-low.github.io/Nutri/


Publication du site assurée par le workflow GitHub Actions `.github/workflows/deploy.yml`.
