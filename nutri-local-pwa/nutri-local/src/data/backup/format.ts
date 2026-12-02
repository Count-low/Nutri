import { DB_VERSION, PERSONAL_STORES } from '../idb/schema.ts';

export const BACKUP_FORMAT = 'nutri-local-backup';
export const BACKUP_FORMAT_VERSION = 1;
export const SAFETY_KEEP = 3; // sauvegardes de sécurité conservées

type Row = Record<string, unknown>;
export type BackupData = Record<(typeof PERSONAL_STORES)[number], Row[]>;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  formatVersion: number;
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  installId: string | null;
  counts: Record<string, number>;
  checksum: { algorithm: 'SHA-256'; value: string };
  data: BackupData;
}

export class BackupError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export const CURRENT_SCHEMA = DB_VERSION;

/** JSON canonique (clés triées) : l'empreinte ne dépend pas de l'ordre des clés. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}
