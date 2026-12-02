import { registerSW } from 'virtual:pwa-register';

export interface UpdateState { needRefresh: boolean; offlineReady: boolean; error: string | null }
let state: UpdateState = { needRefresh: false, offlineReady: false, error: null };
const listeners = new Set<() => void>();
const set = (p: Partial<UpdateState>) => { state = { ...state, ...p }; listeners.forEach((l) => l()); };
let apply: ((reload?: boolean) => Promise<void>) | null = null;

export const updates = {
  getSnapshot: () => state,
  subscribe: (l: () => void) => { listeners.add(l); return () => listeners.delete(l); },
  /** Active la nouvelle version (rechargement de la page). À n'appeler que lorsqu'aucune écriture n'est en cours. */
  applyUpdate: () => apply?.(true),
};

/** Stratégie « prompt » : une nouvelle version est téléchargée en arrière-plan, mais activée seulement sur demande. */
export function initServiceWorker(): void {
  apply = registerSW({
    immediate: true,
    onNeedRefresh: () => set({ needRefresh: true }),
    onOfflineReady: () => set({ offlineReady: true }),
    onRegisterError: (e) => set({ error: e instanceof Error ? e.message : String(e) }),
  });
}
