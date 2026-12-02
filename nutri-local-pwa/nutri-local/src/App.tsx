import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { startRuntime, status, type Runtime } from './runtime.ts';
import { updates } from './pwa/updates.ts';
import { StatusPill } from './ui/StatusPill.tsx';
import { NutritionScreen } from './ui/NutritionScreen.tsx';

export function App() {
  const [rt, setRt] = useState<Runtime | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const started = useRef(false);
  const upd = useSyncExternalStore(updates.subscribe, updates.getSnapshot);
  const st = useSyncExternalStore(status.subscribe, status.getSnapshot);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!('indexedDB' in window)) {
      setError("IndexedDB n'est pas disponible dans ce navigateur (navigation privée ?). Aucune donnée ne pourrait être conservée.");
      return;
    }
    startRuntime(() => setStale(true)).then(
      setRt,
      (e) => setError(e instanceof Error ? e.message : String(e)),
    );
  }, []);

  return (
    <>
      {upd.needRefresh && (
        <div className="update-banner">
          Une nouvelle version de Nutri-Local est prête.
          <button disabled={st.kind === 'saving'} onClick={() => void updates.applyUpdate()}>Mettre à jour</button>
        </div>
      )}
      {stale && <div className="app-error">La base de données a changé dans un autre onglet. Recharge cette page.</div>}
      {error && <div className="app-error">{error}</div>}
      {!rt && !error && <div className="loading-screen">Ouverture de Nutri-Local…</div>}
      {rt && <NutritionScreen rt={rt} />}
    </>
  );
}
