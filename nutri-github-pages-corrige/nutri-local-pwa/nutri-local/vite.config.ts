import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf8')) as { version: string };
// Dépôt GitHub : Count-low/Nutri → GitHub Pages : https://count-low.github.io/Nutri/
// Le chemin est sensible à la casse. VITE_BASE peut le remplacer pour un autre hébergement.
const base = process.env.VITE_BASE ?? '/Nutri/';

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt', // jamais de rechargement automatique : l'utilisateur choisit le moment
      includeAssets: ['apple-touch-icon.png', 'favicon.svg'],
      manifest: {
        id: base,
        name: 'Nutri-Local',
        short_name: 'Nutri-Local',
        description: 'Journal alimentaire et suivi physique. Données stockées uniquement sur cet appareil.',
        lang: 'fr',
        start_url: base,
        scope: base,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0B0B10',
        theme_color: '#0B0B10',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,json,woff2}'],
        cleanupOutdatedCaches: true,
        navigateFallback: 'index.html',
      },
    }),
  ],
  build: { outDir: 'dist', target: 'es2022' },
});
