import { useSyncExternalStore } from 'react';
import { cloudSyncStatus } from '../data/cloudSync.ts';

export function CloudSyncPill() {
  const state = useSyncExternalStore(cloudSyncStatus.subscribe, cloudSyncStatus.getSnapshot);
  const label = state.kind === 'syncing'
    ? 'Synchronisation…'
    : state.kind === 'synced'
      ? 'Synchronisé'
      : state.kind === 'offline'
        ? 'Hors ligne · en attente'
        : state.kind === 'error'
          ? 'Synchronisation à vérifier'
          : 'Cloud en attente';
  const title = state.kind === 'synced'
    ? `Dernière synchronisation : ${new Date(state.at).toLocaleString('fr-FR')}`
    : state.message ?? label;
  return <span className={`cloud-sync-pill ${state.kind}`} role="status" title={title}><span className="cloud-sync-dot"/>{label}</span>;
}
