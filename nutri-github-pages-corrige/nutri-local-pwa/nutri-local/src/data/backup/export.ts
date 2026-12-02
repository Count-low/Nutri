import { LOCAL_ONLY_META_KEYS, PERSONAL_STORES, STORES, DB_VERSION } from '../idb/schema.ts';
import { read, req, type Writer } from '../idb/writer.ts';
import { putMetaTx } from '../repositories.ts';
import { newId } from '../../domain/ids.ts';
import { BACKUP_FORMAT, BACKUP_FORMAT_VERSION, canonicalJson, sha256Hex, type BackupData, type BackupFile } from './format.ts';

type Row = Record<string, unknown>;

/** Instantané COHÉRENT de toutes les données personnelles (une seule transaction de lecture). */
export async function buildBackup(db: IDBDatabase, appVersion: string): Promise<BackupFile> {
  const data = {} as BackupData;
  await read(db, PERSONAL_STORES, async (tx) => {
    await Promise.all(
      PERSONAL_STORES.map(async (name) => {
        let rows = (await req(tx.objectStore(name).getAll())) as Row[];
        if (name === 'app_meta') rows = rows.filter((r) => !LOCAL_ONLY_META_KEYS.includes(String(r.key)));
        const kp = STORES[name].keyPath;
        data[name] = rows.sort((a, b) => String(a[kp]).localeCompare(String(b[kp])));
      }),
    );
  });
  const installId = (data.app_meta.find((r) => r.key === 'install_id')?.value as string | undefined) ?? null;
  return {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    schemaVersion: DB_VERSION,
    appVersion,
    createdAt: new Date().toISOString(),
    installId,
    counts: Object.fromEntries(PERSONAL_STORES.map((n) => [n, data[n].length])),
    checksum: { algorithm: 'SHA-256', value: await sha256Hex(canonicalJson(data)) },
    data,
  };
}

export const serializeBackup = (f: BackupFile): string => JSON.stringify(f, null, 1);

export function backupFileName(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `nutri-local-sauvegarde-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

/** Export + trace dans le journal. « success » = fichier GÉNÉRÉ ; sa remise à l'utilisateur n'est pas vérifiable ici. */
export async function exportBackup(db: IDBDatabase, writer: Writer, appVersion: string) {
  const file = await buildBackup(db, appVersion);
  const text = serializeBackup(file);
  const fileName = backupFileName();
  await writer.write(['backup_log'], (tx) => {
    tx.objectStore('backup_log').add({
      id: newId(), kind: 'export_json', status: 'success', file_name: fileName, size_bytes: text.length,
      checksum: file.checksum.value, schema_version: file.schemaVersion, details: 'fichier généré', created_at: new Date().toISOString(),
    });
  });
  return { file, text, fileName };
}

/** Mémorise la dernière sauvegarde EXTERNE (fichier remis à l'utilisateur), distincte de l'enregistrement automatique. */
export function markExportDelivered(writer: Writer, method: 'share' | 'download'): Promise<void> {
  return writer.write(['app_meta'], (tx) => {
    putMetaTx(tx, 'last_export_at', new Date().toISOString());
    putMetaTx(tx, 'last_export_method', method);
  });
}
