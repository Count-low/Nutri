import { openDb } from './data/idb/database.ts';
import { Writer } from './data/idb/writer.ts';
import { SaveStatusStore } from './domain/saveStatus.ts';
import { openInstallation, type InstallationInfo } from './domain/installation.ts';

export interface Runtime { db: IDBDatabase; writer: Writer; status: SaveStatusStore; install: InstallationInfo }
export const status = new SaveStatusStore();

/** Ouvre la base, migre si besoin, enregistre l'ouverture de l'application. */
export async function startRuntime(onVersionChange: () => void): Promise<Runtime> {
  const db = await openDb(undefined, onVersionChange);
  const writer = new Writer(db, status);
  const install = await openInstallation(writer);
  return { db, writer, status, install };
}
