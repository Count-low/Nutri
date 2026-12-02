import { useSyncExternalStore } from 'react';
import { status } from '../runtime.ts';

const LABEL = { idle: 'Prêt', saving: 'Enregistrement en cours…', saved: 'Enregistré', error: "Erreur d'enregistrement" } as const;

export function StatusPill() {
  const s = useSyncExternalStore(status.subscribe, status.getSnapshot);
  return (
    <span className="pill" role="status" aria-live="polite" title={s.kind === 'error' ? s.message : 'Enregistrement local effectué avant l’envoi vers le cloud'}>
      <span className={`dot ${s.kind}`} />
      {LABEL[s.kind]}
    </span>
  );
}
