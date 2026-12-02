import { DB_NAME, DB_VERSION } from './schema.ts';
import { upgradeDatabase } from './migrations.ts';

export class DbVersionError extends Error {}

export function openDb(name: string = DB_NAME, onVersionChange?: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      try {
        upgradeDatabase(req.result, ev.oldVersion, req.transaction!);
      } catch (e) {
        req.transaction?.abort();
        reject(e);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); onVersionChange?.(); };
      resolve(db);
    };
    req.onerror = () => {
      const err = req.error;
      reject(
        err?.name === 'VersionError'
          ? new DbVersionError("Les données sont dans une version plus récente que cette application. Mets l'application à jour.")
          : err ?? new Error("Ouverture d'IndexedDB impossible"),
      );
    };
    req.onblocked = () => {};
  });
}

export function deleteDb(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}
