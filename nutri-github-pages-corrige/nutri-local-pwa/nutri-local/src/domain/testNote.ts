// Zone de test de l'étape 1 (prouve l'enregistrement automatique). Sera retirée avec l'écran de test.
import type { Writer } from '../data/idb/writer.ts';
import { putMetaTx, readMeta } from '../data/repositories.ts';

const KEY = 'dev_test_note';
export const saveTestNote = (w: Writer, text: string) => w.write(['app_meta'], (tx) => putMetaTx(tx, KEY, text));
export const loadTestNote = (db: IDBDatabase) => readMeta(db, KEY);
