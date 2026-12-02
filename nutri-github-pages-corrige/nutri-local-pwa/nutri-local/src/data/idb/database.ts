import { DB_NAME, DB_VERSION } from './schema.ts';
import { upgradeDatabase } from './migrations.ts';

export class DbVersionError extends Error {}

/** Ouvre (ou crée au premier lancement) la base, puis applique les migrations en attente. */
export function openDb(name: string = DB_NAME, onVersionChange?: () => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      try {
        upgradeDatabase(req.result, ev.oldVersion, req.transaction!);
      } catch (e) {
        req.transaction?.abort(); // migration en échec : rien n'est appliqué
        reject(e);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); onVersionChange?.(); }; // un autre onglet met à jour la base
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
    req.onblocked = () => { /* un autre onglet garde l'ancienne version ouverte : on attend sa fermeture */ };
  });
}

export function deleteDb(name: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.deleteDatabase(name);
    r.onsuccess = () => resolve();
    r.onerror = () => reject(r.error);
  });
}
