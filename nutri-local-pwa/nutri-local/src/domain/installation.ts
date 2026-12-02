import type { Writer } from '../data/idb/writer.ts';
import { req } from '../data/idb/writer.ts';
import { getMetaTx, putMetaTx } from '../data/repositories.ts';
import { newId } from './ids.ts';

export interface InstallationInfo { installId: string; createdAt: string; openCount: number }

/** À chaque démarrage : crée l'identité + le profil au 1er lancement, incrémente le compteur d'ouvertures. */
export function openInstallation(writer: Writer): Promise<InstallationInfo> {
  return writer.write(['app_meta', 'profile'], async (tx) => {
    let installId = await getMetaTx(tx, 'install_id');
    let createdAt = await getMetaTx(tx, 'created_at');
    if (!installId || !createdAt) {
      installId = newId();
      createdAt = new Date().toISOString();
      putMetaTx(tx, 'install_id', installId);
      putMetaTx(tx, 'created_at', createdAt);
    }
    const profile = await req(tx.objectStore('profile').get(1));
    if (!profile) {
      const now = new Date().toISOString();
      tx.objectStore('profile').put({
        id: 1, display_name: null, unit_system: 'metric', locale: 'fr-FR',
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', created_at: now, updated_at: now,
      });
    }
    const openCount = Number((await getMetaTx(tx, 'open_count')) ?? '0') + 1;
    putMetaTx(tx, 'open_count', String(openCount));
    return { installId, createdAt, openCount };
  });
}
