import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { startRuntime, status, type Runtime } from './runtime.ts';
import { updates } from './pwa/updates.ts';
import { StatusPill } from './ui/StatusPill.tsx';
import { DataScreen } from './ui/DataScreen.tsx';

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
    if (!('indexedDB' in window)) { setError("IndexedDB n'est pas disponible dans ce navigateur (navigation privée ?). Aucune donnée ne pourrait être conservée."); return; }
    startRuntime(() => setStale(true)).then(setRt, (e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <>
      <div className="top"><b>Nutri-Local</b><StatusPill /></div>
      {upd.needRefresh && (
        <div className="warn">
          Une nouvelle version est prête.{' '}
          <button disabled={st.kind === 'saving'} onClick={() => void updates.applyUpdate()}>Mettre à jour</button>
        </div>
      )}
      {stale && <div className="banner ko">Une autre fenêtre met à jour la base de données. Recharge cette page.</div>}
      {error && <div className="banner ko">{error}</div>}
      {!rt && !error && <p className="sub">Ouverture de la base locale…</p>}
      {rt && <DataScreen rt={rt} />}
    </>
  );
}
