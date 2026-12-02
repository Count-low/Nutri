import { supabase } from './supabaseClient.ts';

export type CloudSyncState =
  | { kind: 'idle'; message?: string }
  | { kind: 'syncing'; message?: string }
  | { kind: 'synced'; at: string; message?: string }
  | { kind: 'offline'; message?: string }
  | { kind: 'error'; message: string };

class CloudSyncStatusStore {
  private state: CloudSyncState = { kind: 'idle' };
  private listeners = new Set<() => void>();

  getSnapshot = (): CloudSyncState => this.state;
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  set(state: CloudSyncState) {
    this.state = state;
    this.listeners.forEach((listener) => listener());
  }
}

export const cloudSyncStatus = new CloudSyncStatusStore();

const COLLECTIONS = [
  'profile',
  'body_stats_versions',
  'nutrition_goals',
  'meal_categories',
  'user_foods',
  'food_log_entries',
  'measurements',
] as const;

type Collection = typeof COLLECTIONS[number];
type Row = Record<string, unknown>;
interface CloudRow {
  collection: Collection;
  record_id: string;
  data: Row;
  updated_at?: string;
}

function primaryKey(collection: Collection, row: Row): string {
  const key = collection === 'profile' ? row.id : row.id;
  if (key === undefined || key === null || String(key).length === 0) {
    throw new Error(`Enregistrement sans identifiant dans « ${collection} ».`);
  }
  return String(key);
}

function rowTime(collection: Collection, row: Row): number {
  // Les catégories par défaut sont recréées à l'installation sur chaque appareil.
  // Une copie cloud existante doit donc prévaloir tant qu'aucune modification locale n'est datée.
  if (collection === 'meal_categories' && Number(row.is_default) === 1 && !row.archived_at && !row.updated_at) return 0;
  const value = row.updated_at ?? row.deleted_at ?? row.archived_at ?? row.created_at;
  if (typeof value !== 'string') return 0;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : 0;
}

function toJsonRow(row: unknown): Row {
  const json = JSON.parse(JSON.stringify(row)) as unknown;
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new Error('Un enregistrement local ne peut pas être synchronisé.');
  }
  return json as Row;
}

function getAll(db: IDBDatabase, storeName: Collection): Promise<Row[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const request = tx.objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result as Row[]);
    request.onerror = () => reject(request.error ?? new Error('Lecture locale impossible.'));
    tx.onabort = () => reject(tx.error ?? new Error('Lecture locale annulée.'));
  });
}

function applyRemoteRows(db: IDBDatabase, rows: Array<{ collection: Collection; data: Row }>): Promise<void> {
  if (!rows.length) return Promise.resolve();
  const stores = [...new Set(rows.map((row) => row.collection))];
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, 'readwrite');
    for (const row of rows) {
      const key = row.data.id as IDBValidKey;
      const store = tx.objectStore(row.collection);
      const request = store.get(key);
      request.onsuccess = () => {
        const current = request.result as Row | undefined;
        // Recontrôle la version locale au moment précis de l'écriture pour ne pas
        // écraser une saisie effectuée pendant le téléchargement cloud.
        if (!current || rowTime(row.collection, row.data) >= rowTime(row.collection, current)) {
          store.put(row.data);
        }
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Écriture des données synchronisées impossible.'));
    tx.onabort = () => reject(tx.error ?? new Error('Synchronisation locale annulée.'));
  });
}

export class CloudSyncController {
  private db: IDBDatabase;
  private userId: string;
  private ready = false;
  private stopped = false;
  private running: Promise<void> | null = null;
  private rerun = false;
  private debounce: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private onOnline = () => { void this.syncNow(); };
  private onFocus = () => { if (document.visibilityState === 'visible') void this.syncNow(); };

  constructor(db: IDBDatabase, userId: string) {
    this.db = db;
    this.userId = userId;
  }

  async initialize(): Promise<void> {
    this.ready = true;
    window.addEventListener('online', this.onOnline);
    window.addEventListener('focus', this.onFocus);
    document.addEventListener('visibilitychange', this.onFocus);
    this.poll = setInterval(() => {
      if (document.visibilityState === 'visible') void this.syncNow();
    }, 30_000);
    await this.syncNow();
  }

  notifyLocalWrite(stores: readonly string[]): void {
    if (!this.ready || this.stopped || !stores.some((name) => COLLECTIONS.includes(name as Collection))) return;
    if (this.debounce) clearTimeout(this.debounce);
    this.debounce = setTimeout(() => { void this.syncNow(); }, 650);
  }

  async syncNow(): Promise<void> {
    if (this.stopped || !this.ready || !supabase) return;
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.rerun = false;
        await this.syncPass();
      } while (this.rerun && !this.stopped);
    })().finally(() => { this.running = null; });
    return this.running;
  }

  stop(): void {
    this.stopped = true;
    if (this.debounce) clearTimeout(this.debounce);
    if (this.poll) clearInterval(this.poll);
    window.removeEventListener('online', this.onOnline);
    window.removeEventListener('focus', this.onFocus);
    document.removeEventListener('visibilitychange', this.onFocus);
  }

  private async fetchCloudRows(): Promise<CloudRow[]> {
    if (!supabase) throw new Error('Supabase n’est pas configuré.');
    const rows: CloudRow[] = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
      const { data, error } = await supabase
        .from('nutri_user_data')
        .select('collection,record_id,data,updated_at')
        .eq('user_id', this.userId)
        .range(offset, offset + pageSize - 1);
      if (error) throw error;
      const page = (data ?? []) as unknown as CloudRow[];
      rows.push(...page.filter((row) => COLLECTIONS.includes(row.collection)));
      if (page.length < pageSize) break;
    }
    return rows;
  }

  private async syncPass(): Promise<void> {
    if (!supabase || this.stopped) return;
    if (!navigator.onLine) {
      cloudSyncStatus.set({ kind: 'offline', message: 'Les modifications restent enregistrées sur cet appareil et seront synchronisées au retour du réseau.' });
      return;
    }
    cloudSyncStatus.set({ kind: 'syncing' });
    try {
      const remote = await this.fetchCloudRows();
      if (this.stopped) return;
      const remoteByKey = new Map(remote.map((row) => [`${row.collection}\u0000${row.record_id}`, row]));
      const localRows = new Map<Collection, Row[]>();
      for (const collection of COLLECTIONS) localRows.set(collection, await getAll(this.db, collection));

      const remoteToApply: Array<{ collection: Collection; data: Row }> = [];
      const toUpload: Array<{ user_id: string; collection: Collection; record_id: string; data: Row }> = [];

      for (const collection of COLLECTIONS) {
        const locals = localRows.get(collection) ?? [];
        const localIds = new Set<string>();
        for (const raw of locals) {
          const data = toJsonRow(raw);
          const recordId = primaryKey(collection, data);
          localIds.add(recordId);
          const cloud = remoteByKey.get(`${collection}\u0000${recordId}`);
          if (!cloud) {
            toUpload.push({ user_id: this.userId, collection, record_id: recordId, data });
            continue;
          }
          if (rowTime(collection, data) > rowTime(collection, cloud.data) && rowTime(collection, data) !== 0) {
            toUpload.push({ user_id: this.userId, collection, record_id: recordId, data });
          } else {
            remoteToApply.push({ collection, data: cloud.data });
          }
        }
        for (const cloud of remote) {
          if (cloud.collection === collection && !localIds.has(cloud.record_id)) {
            remoteToApply.push({ collection, data: cloud.data });
          }
        }
      }

      if (this.stopped) return;
      await applyRemoteRows(this.db, remoteToApply);
      if (this.stopped) return;
      for (let i = 0; i < toUpload.length; i += 100) {
        const batch = toUpload.slice(i, i + 100);
        const { error } = await supabase
          .from('nutri_user_data')
          .upsert(batch, { onConflict: 'user_id,collection,record_id' });
        if (error) throw error;
      }
      cloudSyncStatus.set({ kind: 'synced', at: new Date().toISOString() });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      cloudSyncStatus.set(navigator.onLine
        ? { kind: 'error', message }
        : { kind: 'offline', message: 'Connexion absente : les données restent sur cet appareil en attendant la synchronisation.' });
    }
  }
}
