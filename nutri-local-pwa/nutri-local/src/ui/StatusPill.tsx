import { useSyncExternalStore } from 'react';
import { status } from '../runtime.ts';

const LABEL = { idle: 'Prêt', saving: 'Enregistrement en cours…', saved: 'Enregistré', error: "Erreur d'enregistrement" } as const;

export function StatusPill() {
  const s = useSyncExternalStore(status.subscribe, status.getSnapshot);
  return (
    <span className="pill" role="status" aria-live="polite" title={s.kind === 'error' ? s.message : 'Enregistré sur cet appareil uniquement — ce n’est pas une sauvegarde externe'}>
      <span className={`dot ${s.kind}`} />
      {LABEL[s.kind]}
    </span>
  );
}
