import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Session } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './data/supabaseClient.ts';
import { startRuntime, setRuntimeProfileName, status, type Runtime } from './runtime.ts';
import { updates } from './pwa/updates.ts';
import { NutritionScreen } from './ui/NutritionScreen.tsx';
import { AuthScreen } from './ui/AuthScreen.tsx';

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [recovery, setRecovery] = useState(false);
  const [rt, setRt] = useState<Runtime | null>(null);
  const [profileName, setProfileName] = useState('');
  const [opening, setOpening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);
  const [supported, setSupported] = useState(true);
  const upd = useSyncExternalStore(updates.subscribe, updates.getSnapshot);
  const save = useSyncExternalStore(status.subscribe, status.getSnapshot);
  const runtimeRef = useRef<Runtime | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured || !supabase) {
      setAuthReady(true);
      return;
    }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      if (event === 'INITIAL_SESSION') setAuthReady(true);
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') setRecovery(false);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!('indexedDB' in window) || !globalThis.crypto?.subtle) {
      setSupported(false);
      return;
    }
    setSupported(true);
  }, []);

  useEffect(() => {
    if (!session || recovery || !supabase || !supported) {
      setRt(null);
      runtimeRef.current = null;
      setOpening(false);
      return;
    }
    let cancelled = false;
    setRt(null);
    setOpening(true);
    setError(null);
    setStale(false);

    void (async () => {
      const metadataName = session.user.user_metadata?.pseudonym;
      let name = typeof metadataName === 'string' ? metadataName : '';
      // Le pseudonyme est conservé dans les métadonnées Auth pour permettre l'ouverture hors ligne.
      // Si le réseau est disponible, la table profiles reste la référence la plus récente.
      if (navigator.onLine) {
        const { data: account, error: accountError } = await supabase
          .from('profiles')
          .select('pseudonym')
          .eq('user_id', session.user.id)
          .maybeSingle();
        if (!accountError && typeof account?.pseudonym === 'string') name = account.pseudonym;
      }
      if (name.length < 2) name = session.user.email?.split('@')[0] ?? '';
      if (name.length < 2) throw new Error('Le pseudonyme du compte est introuvable. Reconnecte-toi avec Internet.');

      // Une base locale indépendante par UUID Supabase : les anciens profils de test ne sont jamais réutilisés.
      const databaseName = `nutrilocal_account_${session.user.id.replace(/-/g, '')}`;
      const runtime = await startRuntime(() => setStale(true), databaseName, session.user.id);
      await setRuntimeProfileName(runtime, name);
      if (cancelled) {
        runtime.sync?.stop();
        runtime.db.close();
        return;
      }
      runtimeRef.current = runtime;
      setProfileName(name);
      setRt(runtime);
    })().catch((e) => {
      if (!cancelled) setError(e instanceof Error ? e.message : String(e));
    }).finally(() => {
      if (!cancelled) setOpening(false);
    });

    return () => {
      cancelled = true;
      const current = runtimeRef.current;
      if (current) {
        current.sync?.stop();
        current.db.close();
        runtimeRef.current = null;
      }
    };
  }, [session?.user.id, recovery, supported]);

  const updatePseudonym = async (nextName: string) => {
    if (!supabase || !session) throw new Error('Aucun compte connecté.');
    const name = nextName.trim();
    if (name.length < 2 || name.length > 32) throw new Error('Le pseudonyme doit contenir entre 2 et 32 caractères.');
    const { error: profileError } = await supabase
      .from('profiles')
      .update({ pseudonym: name, updated_at: new Date().toISOString() })
      .eq('user_id', session.user.id);
    if (profileError) throw profileError;
    const { error: metadataError } = await supabase.auth.updateUser({ data: { pseudonym: name } });
    if (metadataError) throw new Error('Le pseudonyme est enregistré, mais sa copie de connexion n’a pas pu être actualisée. Reconnecte-toi avec Internet.');
    setProfileName(name);
    if (runtimeRef.current) await setRuntimeProfileName(runtimeRef.current, name);
  };

  const signOut = async () => {
    const current = runtimeRef.current;
    current?.sync?.stop();
    current?.db.close();
    runtimeRef.current = null;
    setRt(null);
    setProfileName('');
    if (!supabase) return;
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
    if (signOutError) setError(signOutError.message);
  };

  if (!isSupabaseConfigured) {
    return <main className="auth-page"><div className="auth-brand-mark">N</div><section className="auth-card">
      <h1>Configuration incomplète</h1>
      <p>La connexion Supabase n’est pas configurée pour cette version. Vérifie les variables VITE_SUPABASE_URL et VITE_SUPABASE_PUBLISHABLE_KEY dans les variables Actions de GitHub, puis relance le déploiement.</p>
    </section></main>;
  }

  return (
    <>
      {upd.needRefresh && (
        <div className="update-banner">
          Une nouvelle version de Nutri-Local est prête.
          <button disabled={save.kind === 'saving'} onClick={() => void updates.applyUpdate()}>Mettre à jour</button>
        </div>
      )}
      {!supported && <div className="app-error">Ce navigateur ne prend pas en charge IndexedDB ou les fonctions cryptographiques nécessaires. Ouvre l’application dans Safari ou un navigateur récent.</div>}
      {authReady && !session && !recovery && <AuthScreen onRecoveryDone={() => setRecovery(false)} />}
      {authReady && recovery && <AuthScreen recovery onRecoveryDone={() => setRecovery(false)} />}
      {!authReady && <div className="loading-screen">Vérification de la session…</div>}
      {opening && <div className="loading-screen">Ouverture du compte et synchronisation des données…</div>}
      {error && !rt && <div className="app-error" role="alert">{error}</div>}
      {stale && rt && <div className="app-error">La base locale a changé dans un autre onglet. Recharge cette page.</div>}
      {rt && <NutritionScreen rt={rt} profileName={profileName} email={session?.user.email ?? ''} onUpdatePseudonym={updatePseudonym} onSignOut={() => void signOut()} />}
    </>
  );
}
