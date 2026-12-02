# Migration Capacitor + SQLite → PWA + IndexedDB (étape 1)

Copie de sécurité : tag Git `capacitor-sqlite-final` + archive `nutri-local-SAUVEGARDE-capacitor-sqlite.zip`.

## Retiré
`@capacitor/core|cli|ios`, `@capacitor-community/sqlite`, `capacitor.config.ts`, adaptateur SQLite natif, moteur de migrations SQL, scripts iOS, écran de test SQLite, tests `node:sqlite`. Aucune donnée n'était à migrer (données de test seulement).

## Conservé
Découpage interface / domaine / données, schéma des 10 tables (transposé en 11 stores IndexedDB avec les mêmes index), catégories par défaut, règles métier (instantanés, mesures en ajout seul, jour local, `NULL` ≠ 0), migrations versionnées (désormais `upgradeneeded`). Le schéma SQL d'origine est gardé comme référence : `docs/reference/001_initial.sql.ts.txt`.

## Règles que SQLite appliquait seul et qu'IndexedDB n'applique pas
| Règle SQL d'origine | Réimplémentation | Étape |
|---|---|---|
| `CHECK` (quantité > 0, bornes nutritionnelles, unités, base g/ml) | validation avant écriture | 2, 3, 4 |
| `CHECK date(...)` (dates réelles) | validation de dates | 2, 4 |
| Clés étrangères / `ON DELETE SET NULL / RESTRICT` | vérifications dans la même transaction | 2 |
| Unicité du nom de catégorie actif (insensible à la casse) | vérification dans la transaction | 2 |
| Unicité `(source, source_record_id)` des aliments | index IndexedDB unique (déjà en place) | 3 |
| Mesure : valeur ≠ 0 et `percent` < 100, correction par nouvelle ligne | validation + dépôt sans mise à jour | 4 |
| Les 22 tests SQL | à réécrire contre IndexedDB, au fil des étapes | 2–4 |

## Tests (étape 1)
**Automatiques (21, `npm test`, fake-indexeddb)** : création des stores et index, catégories par défaut, réouverture sans perte, refus d'une base plus récente, 100 écritures rapides, écriture confirmée avant « Enregistré », atomicité, rollback, erreurs signalées, identité d'installation, export, aller-retour entre deux appareils simulés, sauvegarde de sécurité, restauration atomique, 12 types de fichiers invalides, 5 000 entrées. Validés par 4 « mutants » (code volontairement cassé : les tests échouent bien).

**Vérifiés sur le build** : compilation, manifeste, chemins sous `/nutri-local/`, 15 fichiers pré-cachés, service HTTP et types de contenu, dimensions des icônes.

**NON testés (à faire sur appareil après déploiement)** : installation depuis Safari, exécution réelle du service worker, hors-ligne, persistance après fermeture/redémarrage sur iPhone, séparation Safari / app installée, feuille de partage et import de fichier sur iPhone, mise à jour via la bannière, déploiement GitHub Pages, comportement de `persist()` sur iOS.
