import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createLocalProfile, listProfiles, verifyProfilePin, type LocalProfile } from './data/profiles/profileStore.ts';
import { startRuntime, setRuntimeProfileName, status, type Runtime } from './runtime.ts';
import { updates } from './pwa/updates.ts';
import { NutritionScreen } from './ui/NutritionScreen.tsx';
import { ProfileGate } from './ui/ProfileGate.tsx';

export function App() {
  const [profiles, setProfiles] = useState<LocalProfile[]>([]);
  const [profilesLoading, setProfilesLoading] = useState(true);
  const [rt, setRt] = useState<Runtime | null>(null);
  const [activeProfile, setActiveProfile] = useState<LocalProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [supported, setSupported] = useState(true);
  const upd = useSyncExternalStore(updates.subscribe, updates.getSnapshot);
  const save = useSyncExternalStore(status.subscribe, status.getSnapshot);
  const runtimeRef = useRef<Runtime | null>(null);

  const refreshProfiles = useCallback(async () => {
    setProfilesLoading(true);
    try {
      setProfiles(await listProfiles());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setProfilesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!('indexedDB' in window) || !globalThis.crypto?.subtle) {
      setSupported(false);
      setProfilesLoading(false);
      return;
    }
    void refreshProfiles();
  }, [refreshProfiles]);

  const openProfile = async (profile: LocalProfile) => {
    setError(null);
    const runtime = await startRuntime(() => setStale(true), profile.databaseName);
    try {
      await setRuntimeProfileName(runtime, profile.name);
      runtimeRef.current = runtime;
      setRt(runtime);
      setActiveProfile(profile);
      setStale(false);
    } catch (e) {
      runtime.db.close();
      throw e;
    }
  };

  const handleUnlock = async (profile: LocalProfile, pin: string) => {
    const verified = await verifyProfilePin(profile.id, pin);
    await openProfile(verified);
  };

  const handleCreate = async (name: string, pin: string) => {
    const profile = await createLocalProfile(name, pin);
    await refreshProfiles();
    await openProfile(profile);
  };

  const lockProfile = () => {
    runtimeRef.current?.db.close();
    runtimeRef.current = null;
    setRt(null);
    setActiveProfile(null);
    setError(null);
    void refreshProfiles();
  };

  useEffect(() => () => { runtimeRef.current?.db.close(); }, []);

  return (
    <>
      {upd.needRefresh && (
        <div className="update-banner">
          Une nouvelle version de Nutri-Local est prête.
          <button disabled={save.kind === 'saving'} onClick={() => void updates.applyUpdate()}>Mettre à jour</button>
        </div>
      )}
      {!supported && <div className="app-error">Ce navigateur ne prend pas en charge le stockage local sécurisé nécessaire aux profils Nutri-Local. Ouvre l’application dans Safari ou un navigateur récent.</div>}
      {error && !rt && <div className="app-error">{error}</div>}
      {stale && rt && <div className="app-error">La base de données a changé dans un autre onglet. Recharge cette page.</div>}
      {profilesLoading && !rt && supported && <div className="loading-screen">Chargement des profils…</div>}
      {!profilesLoading && !rt && supported && <ProfileGate profiles={profiles} loading={false} onUnlock={handleUnlock} onCreate={handleCreate} />}
      {rt && activeProfile && <NutritionScreen rt={rt} profileName={activeProfile.name} onLockProfile={lockProfile} />}
    </>
  );
}
