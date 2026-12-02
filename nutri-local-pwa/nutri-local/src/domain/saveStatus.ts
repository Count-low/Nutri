import type { StatusSink } from '../data/idb/writer.ts';

export type SaveState =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved'; at: string }
  | { kind: 'error'; message: string };

/** État d'enregistrement affiché dans l'interface. « saved » = écriture CONFIRMÉE par IndexedDB. */
export class SaveStatusStore implements StatusSink {
  private state: SaveState = { kind: 'idle' };
  private pending = 0;
  private hasError = false;
  private listeners = new Set<() => void>();

  getSnapshot = (): SaveState => this.state;
  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private set(s: SaveState) {
    this.state = s;
    this.listeners.forEach((l) => l());
  }

  begin(): void {
    if (this.pending === 0) this.hasError = false; // nouvelle action de l'utilisateur
    this.pending++;
    this.set({ kind: 'saving' });
  }
  ok(): void {
    this.pending--;
    if (this.pending === 0 && !this.hasError) this.set({ kind: 'saved', at: new Date().toISOString() });
  }
  fail(e: unknown): void {
    this.pending--;
    this.hasError = true;
    this.set({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}
