import { DB_VERSION, STORES, type StoreDef } from './schema.ts';

type Upgrade = (db: IDBDatabase, tx: IDBTransaction) => void;

const DEFAULT_CATEGORIES: readonly [string, string, number][] = [
  ['cat_breakfast', 'Petit-déjeuner', 10],
  ['cat_lunch', 'Déjeuner', 20],
  ['cat_dinner', 'Dîner', 30],
  ['cat_snack', 'Collation', 40],
  ['cat_treat', 'Gourmandise', 50],
];

/**
 * Une migration = une fonction par version. Elle s'exécute dans la transaction « versionchange » :
 * atomique (tout ou rien). RÈGLE : on AJOUTE une version (2, 3…), on ne modifie jamais l'ancienne.
 */
const UPGRADES: Record<number, Upgrade> = {
  1: (db, tx) => {
    for (const [name, def] of Object.entries(STORES) as [string, StoreDef][]) {
      const store = db.createObjectStore(name, { keyPath: def.keyPath });
      for (const ix of def.indexes) store.createIndex(ix.name, ix.keyPath, { unique: ix.unique ?? false });
    }
    const now = new Date().toISOString();
    const cats = tx.objectStore('meal_categories');
    for (const [id, name, position] of DEFAULT_CATEGORIES) {
      cats.put({ id, name, position, is_default: 1, archived_at: null, created_at: now });
    }
    tx.objectStore('app_meta').put({
      key: 'schema_history',
      value: JSON.stringify([{ version: 1, name: 'initial', applied_at: now }]),
      updated_at: now,
    });
  },
};

export function upgradeDatabase(db: IDBDatabase, oldVersion: number, tx: IDBTransaction): void {
  for (let v = oldVersion + 1; v <= DB_VERSION; v++) {
    const up = UPGRADES[v];
    if (!up) throw new Error(`Migration ${v} manquante.`);
    up(db, tx);
  }
}
