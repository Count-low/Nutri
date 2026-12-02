import { LOCAL_ONLY_META_KEYS, PERSONAL_STORES, STORES, type StoreName } from '../idb/schema.ts';
import { read, req, type Writer } from '../idb/writer.ts';
import { putMetaTx } from '../repositories.ts';
import { newId } from '../../domain/ids.ts';
import { buildBackup, serializeBackup } from './export.ts';
import {
  BACKUP_FORMAT, BACKUP_FORMAT_VERSION, BackupError, CURRENT_SCHEMA, SAFETY_KEEP,
  canonicalJson, sha256Hex, type BackupFile,
} from './format.ts';

type Row = Record<string, unknown>;

export interface BackupSummary {
  createdAt: string;
  appVersion: string;
  schemaVersion: number;
  installId: string | null;
  counts: Record<string, number>;
  logDateRange: [string, string] | null;
}

const isObj = (v: unknown): v is Row => v !== null && typeof v === 'object' && !Array.isArray(v);

function validKey(store: StoreName, k: unknown): boolean {
  return store === 'profile' ? k === 1 : typeof k === 'string' && k !== '';
}

/** Lit et VALIDE un fichier de sauvegarde. Ne touche à aucune donnée. Lève BackupError si quoi que ce soit est douteux. */
export async function parseBackup(text: string): Promise<{ file: BackupFile; summary: BackupSummary }> {
  let raw: unknown;
  try {
    raw = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new BackupError('invalid_json', "Ce fichier n'est pas un JSON valide.");
  }
  if (!isObj(raw) || raw.format !== BACKUP_FORMAT) throw new BackupError('wrong_format', "Ce fichier n'est pas une sauvegarde Nutri-Local.");
  if (raw.formatVersion !== BACKUP_FORMAT_VERSION) throw new BackupError('format_version', `Format de sauvegarde ${String(raw.formatVersion)} non pris en charge.`);
  const schema = raw.schemaVersion;
  if (typeof schema !== 'number' || !Number.isInteger(schema) || schema < 1) throw new BackupError('schema', 'Version de schéma invalide.');
  if (schema > CURRENT_SCHEMA) throw new BackupError('too_new', `Sauvegarde créée par une version plus récente (schéma ${schema}). Mets l'application à jour avant de restaurer.`);
  if (schema < CURRENT_SCHEMA) throw new BackupError('too_old', `Sauvegarde ancienne (schéma ${schema}) : aucune conversion disponible.`);
  if (!isObj(raw.data) || !isObj(raw.counts) || !isObj(raw.checksum)) throw new BackupError('structure', 'Structure de sauvegarde incomplète.');

  const data = raw.data;
  for (const name of Object.keys(data)) {
    if (!(PERSONAL_STORES as readonly string[]).includes(name)) throw new BackupError('unknown_store', `Table inconnue dans la sauvegarde : ${name}.`);
  }
  for (const name of PERSONAL_STORES) {
    const rows = data[name];
    if (!Array.isArray(rows)) throw new BackupError('missing_store', `Table manquante dans la sauvegarde : ${name}.`);
    const seen = new Set<unknown>();
    for (const r of rows) {
      const k = isObj(r) ? r[STORES[name].keyPath] : undefined;
      if (!isObj(r) || !validKey(name, k)) throw new BackupError('bad_record', `Enregistrement invalide dans ${name}.`);
      if (seen.has(k)) throw new BackupError('duplicate', `Identifiant en double dans ${name}.`);
      seen.add(k);
    }
    if (raw.counts[name] !== rows.length) throw new BackupError('counts', `Nombre d'enregistrements incohérent pour ${name}.`);
  }
  const expected = await sha256Hex(canonicalJson(data));
  if (raw.checksum.algorithm !== 'SHA-256' || raw.checksum.value !== expected) {
    throw new BackupError('checksum', 'Somme de contrôle invalide : le fichier est corrompu ou a été modifié.');
  }

  const file = raw as unknown as BackupFile;
  const dates = (file.data.food_log_entries as Row[]).map((r) => String(r.log_date)).sort();
  return {
    file,
    summary: {
      createdAt: String(file.createdAt), appVersion: String(file.appVersion), schemaVersion: schema, installId: file.installId ?? null,
      counts: file.counts, logDateRange: dates.length ? [dates[0]!, dates[dates.length - 1]!] : null,
    },
  };
}

/** Copie de l'état ACTUEL dans le magasin « safety_backups » (les N dernières). Survit à une restauration. */
export async function createSafetyBackup(db: IDBDatabase, writer: Writer, appVersion: string, reason: string) {
  const file = await buildBackup(db, appVersion);
  const json = serializeBackup(file);
  const id = newId();
  await writer.write(['safety_backups', 'backup_log'], async (tx) => {
    const s = tx.objectStore('safety_backups');
    s.put({ id, created_at: new Date().toISOString(), reason, size_bytes: json.length, counts: file.counts, json });
    const all = ((await req(s.getAll())) as Row[]).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    for (const old of all.slice(SAFETY_KEEP)) s.delete(String(old.id));
    tx.objectStore('backup_log').add({
      id: newId(), kind: 'safety_backup', status: 'success', file_name: null, size_bytes: json.length,
      checksum: file.checksum.value, schema_version: file.schemaVersion, details: reason, created_at: new Date().toISOString(),
    });
  });
  return { id, json, file };
}

export function listSafetyBackups(db: IDBDatabase) {
  return read(db, ['safety_backups'], async (tx) => {
    const rows = (await req(tx.objectStore('safety_backups').getAll())) as Row[];
    return rows
      .map((r) => ({ id: String(r.id), createdAt: String(r.created_at), reason: String(r.reason), sizeBytes: Number(r.size_bytes), counts: r.counts as Record<string, number> }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  });
}

export function getSafetyBackupJson(db: IDBDatabase, id: string): Promise<string | null> {
  return read(db, ['safety_backups'], async (tx) => ((await req(tx.objectStore('safety_backups').get(id))) as Row | undefined)?.json as string ?? null);
}

/**
 * Restauration en mode REMPLACEMENT. Ordre : (1) sauvegarde de sécurité de l'état actuel, confirmée ;
 * (2) remplacement dans UNE transaction : en cas d'erreur, rien n'est modifié.
 * Les clés locales de l'appareil (compteur, dernière sauvegarde…) sont conservées.
 */
export async function restoreBackup(db: IDBDatabase, writer: Writer, file: BackupFile, appVersion: string) {
  const safety = await createSafetyBackup(db, writer, appVersion, 'avant restauration');
  await writer.write([...PERSONAL_STORES, 'backup_log'], async (tx) => {
    const current = (await req(tx.objectStore('app_meta').getAll())) as Row[];
    const keepLocal = current.filter((r) => LOCAL_ONLY_META_KEYS.includes(String(r.key)));
    for (const name of PERSONAL_STORES) {
      const s = tx.objectStore(name);
      s.clear();
      for (const row of file.data[name]) {
        if (name === 'app_meta' && LOCAL_ONLY_META_KEYS.includes(String(row.key))) continue;
        s.put(row);
      }
    }
    for (const r of keepLocal) tx.objectStore('app_meta').put(r);
    putMetaTx(tx, 'last_restore_at', new Date().toISOString());
    tx.objectStore('backup_log').add({
      id: newId(), kind: 'restore', status: 'success', file_name: null, size_bytes: null, checksum: file.checksum.value,
      schema_version: file.schemaVersion, details: `restauré depuis une sauvegarde du ${file.createdAt}`, created_at: new Date().toISOString(),
    });
  });
  return { safetyBackupId: safety.id };
}
