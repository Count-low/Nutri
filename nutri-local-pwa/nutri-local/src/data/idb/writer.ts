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

/** Lecture cohérente (une seule transaction en lecture seule). */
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
 * Écritures SÉRIALISÉES (une transaction à la fois, dans l'ordre d'appel) :
 *  - la promesse ne se résout qu'à l'évènement « complete » de la transaction, c.-à-d. écriture confirmée ;
 *  - toute erreur annule TOUTE la transaction (tout ou rien) ;
 *  - l'état « Enregistré » n'est signalé qu'après cette confirmation.
 * Dans fn : n'attendre QUE des requêtes IndexedDB (sinon la transaction se ferme toute seule).
 */
export class Writer {
  private db: IDBDatabase;
  private sink: StatusSink;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(db: IDBDatabase, sink: StatusSink) {
    this.db = db;
    this.sink = sink;
  }

  write<T>(stores: readonly string[], fn: (tx: IDBTransaction) => T | Promise<T>): Promise<T> {
    this.sink.begin();
    const run = () => this.exec(stores, fn);
    const p = this.tail.then(run, run);
    this.tail = p.then(() => undefined, () => undefined);
    return p.then(
      (v) => { this.sink.ok(); return v; },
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
        (e) => { failed = true; failure = e; try { tx.abort(); } catch { /* déjà terminée */ } },
      );
    });
  }
}
