# Nutri-Local

Journal alimentaire et suivi physique, **100 % local** : application web installable (PWA), données stockées dans IndexedDB sur chaque appareil. Aucun compte, aucun serveur, aucune synchronisation, aucun service payant.

> **État : étape 1/6 terminée** (socle PWA, stockage, installation, sauvegarde/restauration). Le journal alimentaire arrive à l'étape 2.
> L'interface actuelle est un écran « Données & sauvegarde » : ce n'est pas l'interface finale.

URL de l'application une fois déployée : **https://count-low.github.io/Nutri/**

## Mise en ligne (une seule fois)
1. Le dépôt utilisé est `Count-low/Nutri` (public).
2. Le projet se trouve dans `nutri-local-pwa/nutri-local/` à la racine du dépôt.
3. Le workflow de publication doit se trouver dans `.github/workflows/deploy.yml` à la racine du dépôt (et non dans le sous-dossier du projet).
4. Sur GitHub : **Settings > Pages > Build and deployment > Source : GitHub Actions**.
5. Onglet **Actions** : le workflow « Déploiement GitHub Pages » lance les tests, compile le projet depuis son sous-dossier, puis publie `dist/`. Un test qui échoue bloque le déploiement.

> Pages avec un dépôt public est gratuit. Pour un dépôt privé, les conditions dépendent de ton offre GitHub (à vérifier). Le dépôt ne contient que du code : jamais de données personnelles (`.gitignore` bloque les fichiers de sauvegarde).

## Installer sur iPhone
1. Ouvre l'URL dans **Safari** (pas dans un autre navigateur intégré).
2. Bouton **Partager** > **Sur l'écran d'accueil** > Ajouter.
3. Ouvre Nutri-Local **depuis l'icône**. Attention : l'app installée et Safari ont des données **séparées** (voir `docs/stockage-ios-et-limites.md`).

## Mettre à jour l'application
Tu modifies le code, `git push` sur `main` : le déploiement est automatique. Sur l'appareil, une bannière « Une nouvelle version est prête » apparaît ; « Mettre à jour » recharge l'app (bouton désactivé pendant une écriture). Les données ne sont jamais touchées par une mise à jour.

## Développement
- `npm install` · `npm run dev` (ouvre http://localhost:5173/Nutri/) · `npm test` · `npm run build`
- Node ≥ 22.13. Les tests utilisent `fake-indexeddb` (IndexedDB simulé en mémoire).

## Organisation
```
src/data/idb/      schéma, migrations (versionchange), ouverture, Writer (écritures sérialisées et confirmées)
src/data/backup/   format JSON, export, validation/import, sauvegarde de sécurité, restauration atomique
src/data/repositories.ts  accès app_meta
src/domain/        logique métier sans dépendance interface (état d'enregistrement, installation, ids, dates)
src/pwa/           service worker, persistance du stockage, remise des fichiers, détection iOS/standalone
src/ui/            écrans React
scripts/           tests
docs/              documentation (stockage iOS, sauvegarde, migration depuis Capacitor)
```

## Ce qui est testé, et ce qui ne l'est pas
Voir `docs/migration-capacitor-vers-pwa.md`, section « Tests ». En bref : la logique de stockage et de sauvegarde est testée automatiquement ; **l'installation, le hors-ligne, la persistance iOS et le déploiement n'ont pas encore été testés sur un vrai appareil** et sont à valider après le premier déploiement.
