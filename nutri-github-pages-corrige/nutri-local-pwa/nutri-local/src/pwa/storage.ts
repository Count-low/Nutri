export interface StorageInfo {
  persistSupported: boolean;
  persisted: boolean | null; // null = inconnu
  usageBytes: number | null;
  quotaBytes: number | null;
}

export async function getStorageInfo(): Promise<StorageInfo> {
  const s = navigator.storage;
  const est = s?.estimate ? await s.estimate().catch(() => null) : null;
  return {
    persistSupported: typeof s?.persist === 'function',
    persisted: s?.persisted ? await s.persisted().catch(() => null) : null,
    usageBytes: est?.usage ?? null,
    quotaBytes: est?.quota ?? null,
  };
}

/** Demande au navigateur de ne pas effacer les données. Il peut refuser (WebKit décide selon ses propres critères). */
export async function requestPersistence(): Promise<boolean | null> {
  const s = navigator.storage;
  if (!s?.persist) return null;
  if (s.persisted && (await s.persisted())) return true;
  return s.persist().catch(() => false);
}
