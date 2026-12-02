import { openDb } from './data/idb/database.ts';
import { DB_NAME } from './data/idb/schema.ts';
import { req, Writer } from './data/idb/writer.ts';
import { SaveStatusStore } from './domain/saveStatus.ts';
import { openInstallation, type InstallationInfo } from './domain/installation.ts';

export interface Runtime { db: IDBDatabase; writer: Writer; status: SaveStatusStore; install: InstallationInfo }
export const status = new SaveStatusStore();

export async function startRuntime(onVersionChange: () => void, databaseName: string = DB_NAME): Promise<Runtime> {
  const db = await openDb(databaseName, onVersionChange);
  const writer = new Writer(db, status);
  const install = await openInstallation(writer);
  return { db, writer, status, install };
}

export async function setRuntimeProfileName(runtime: Runtime, name: string): Promise<void> {
  await runtime.writer.write(['profile'], async (tx) => {
    const store = tx.objectStore('profile');
    const current = await req(store.get(1)) as Record<string, unknown> | undefined;
    if (!current) throw new Error('Profil local introuvable dans sa base de données.');
    store.put({ ...current, display_name: name, updated_at: new Date().toISOString() });
  });
}
