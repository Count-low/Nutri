import { req, read } from './idb/writer.ts';

export interface MetaRow { key: string; value: string; updated_at: string }

export async function getMetaTx(tx: IDBTransaction, key: string): Promise<string | null> {
  const row = (await req(tx.objectStore('app_meta').get(key))) as MetaRow | undefined;
  return row?.value ?? null;
}

export function putMetaTx(tx: IDBTransaction, key: string, value: string): void {
  tx.objectStore('app_meta').put({ key, value, updated_at: new Date().toISOString() } satisfies MetaRow);
}

export function readMeta(db: IDBDatabase, key: string): Promise<string | null> {
  return read(db, ['app_meta'], (tx) => getMetaTx(tx, key));
}
