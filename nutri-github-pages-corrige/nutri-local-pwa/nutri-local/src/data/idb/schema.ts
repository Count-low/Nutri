// Schéma IndexedDB : transposition du schéma SQL (voir docs/reference). 1 store = 1 table.
export const DB_NAME = 'nutrilocal';
export const DB_VERSION = 1; // = version du schéma ; ne change qu'avec une migration

export interface IndexDef { name: string; keyPath: string | string[]; unique?: boolean }
export interface StoreDef { keyPath: string; indexes: IndexDef[] }

export const STORES = {
  app_meta: { keyPath: 'key', indexes: [] },
  profile: { keyPath: 'id', indexes: [] }, // une seule ligne, id = 1
  body_stats_versions: { keyPath: 'id', indexes: [{ name: 'by_valid_from', keyPath: ['valid_from', 'created_at'] }] },
  nutrition_goals: { keyPath: 'id', indexes: [{ name: 'by_valid_from', keyPath: ['valid_from', 'created_at'] }] },
  meal_categories: { keyPath: 'id', indexes: [{ name: 'by_position', keyPath: 'position' }] },
  foods: {
    keyPath: 'id',
    indexes: [
      { name: 'by_source_record', keyPath: ['source', 'source_record_id'], unique: true },
      { name: 'by_barcode', keyPath: 'barcode' },
    ],
  },
  user_foods: { keyPath: 'id', indexes: [{ name: 'by_name', keyPath: 'name' }] },
  food_log_entries: {
    keyPath: 'id',
    indexes: [
      { name: 'by_date', keyPath: 'log_date' },
      { name: 'by_category_date', keyPath: ['category_id', 'log_date'] },
    ],
  },
  measurements: { keyPath: 'id', indexes: [{ name: 'by_type_date', keyPath: ['type', 'measured_on', 'created_at'] }] },
  backup_log: { keyPath: 'id', indexes: [{ name: 'by_created', keyPath: 'created_at' }] },
  safety_backups: { keyPath: 'id', indexes: [{ name: 'by_created', keyPath: 'created_at' }] },
} satisfies Record<string, StoreDef>;

export type StoreName = keyof typeof STORES;

/** Données PERSONNELLES : exportées et restaurées. (foods = référentiel livré avec l'app ; backup_log et safety_backups = journaux locaux.) */
export const PERSONAL_STORES = [
  'app_meta', 'profile', 'body_stats_versions', 'nutrition_goals',
  'meal_categories', 'user_foods', 'food_log_entries', 'measurements',
] as const satisfies readonly StoreName[];

/** Clés de app_meta propres à CET appareil : jamais exportées, jamais écrasées par une restauration. */
export const LOCAL_ONLY_META_KEYS: readonly string[] = [
  'open_count', 'last_export_at', 'last_export_method', 'last_restore_at', 'schema_history',
];
