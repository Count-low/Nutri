/** Promesse d'une requête IndexedDB. */
export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export interface StatusSink {
  begin(): void;
  ok(): void;
  fail(e: unknown): void;
}

export async function read<T>(db: IDBDatabase, stores: readonly string[], fn: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const tx = db.transaction([...stores], 'readonly');
  const done = new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onabort = () => rej(tx.error ?? new Error('Lecture annulée'));
  });
  const value = await fn(tx);
  await done;
  return value;
}

/**
 * Écritures sérialisées. La promesse ne se résout qu'après la confirmation de la transaction.
 * Dans fn : n'attendre que des requêtes IndexedDB (sinon la transaction se ferme toute seule).
 */
export class Writer {
  private db: IDBDatabase;
  private sink: StatusSink;
  private tail: Promise<unknown> = Promise.resolve();
  private afterWrite?: (stores: readonly string[]) => void;

  constructor(db: IDBDatabase, sink: StatusSink, afterWrite?: (stores: readonly string[]) => void) {
    this.db = db;
    this.sink = sink;
    this.afterWrite = afterWrite;
  }

  write<T>(stores: readonly string[], fn: (tx: IDBTransaction) => T | Promise<T>): Promise<T> {
    this.sink.begin();
    const run = () => this.exec(stores, fn);
    const p = this.tail.then(run, run);
    this.tail = p.then(() => undefined, () => undefined);
    return p.then(
      (v) => { this.sink.ok(); try { this.afterWrite?.(stores); } catch { /* La synchronisation ne doit jamais annuler une écriture locale. */ } return v; },
      (e) => { this.sink.fail(e); throw e; },
    );
  }

  private exec<T>(stores: readonly string[], fn: (tx: IDBTransaction) => T | Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let tx: IDBTransaction;
      try {
        tx = this.db.transaction([...stores], 'readwrite', { durability: 'strict' });
      } catch (e) {
        reject(e);
        return;
      }
      let value: T;
      let failed = false;
      let failure: unknown;
      tx.oncomplete = () => (failed ? reject(failure) : resolve(value));
      tx.onabort = () => reject(failed ? failure : tx.error ?? new Error('Transaction annulée'));
      let p: Promise<T>;
      try {
        p = Promise.resolve(fn(tx));
      } catch (e) {
        p = Promise.reject(e);
      }
      p.then(
        (v) => { value = v; },
        (e) => { failed = true; failure = e; try { tx.abort(); } catch {} },
      );
    });
  }
}
