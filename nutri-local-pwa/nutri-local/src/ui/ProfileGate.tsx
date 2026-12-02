import { useState } from 'react';
import type { LocalProfile } from '../data/profiles/profileStore.ts';

export function ProfileGate({
  profiles,
  loading,
  onUnlock,
  onCreate,
}: {
  profiles: LocalProfile[];
  loading: boolean;
  onUnlock: (profile: LocalProfile, pin: string) => Promise<void>;
  onCreate: (name: string, pin: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<'select' | 'create'>(profiles.length ? 'select' : 'create');
  const [selectedId, setSelectedId] = useState(profiles[0]?.id ?? '');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const selected = profiles.find((p) => p.id === selectedId) ?? null;

  const unlock = async () => {
    if (!selected) return;
    setError('');
    setBusy(true);
    try {
      await onUnlock(selected, pin);
      setPin('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setPin('');
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    setError('');
    if (pin !== confirmPin) { setError('Les deux PIN ne correspondent pas.'); return; }
    setBusy(true);
    try {
      await onCreate(name, pin);
      setName('');
      setPin('');
      setConfirmPin('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="profile-gate">
      <div className="profile-brand-mark">N</div>
      <p className="profile-eyebrow">NUTRI-LOCAL · STOCKAGE SUR CET APPAREIL</p>
      {mode === 'select' && profiles.length > 0 ? (
        <>
          <div className="profile-heading"><h1>Qui utilise Nutri-Local ?</h1><p>Choisis ton profil et saisis ton PIN pour ouvrir tes données.</p></div>
          <div className="profile-cards">
            {profiles.map((profile) => (
              <button type="button" className={selectedId === profile.id ? 'profile-card selected' : 'profile-card'} key={profile.id}
                onClick={() => { setSelectedId(profile.id); setPin(''); setError(''); }}>
                <span className="profile-avatar">{profile.name.trim().slice(0, 1).toLocaleUpperCase('fr')}</span>
                <span className="profile-card-name">{profile.name}</span>
                <span className="profile-card-date">Créé le {new Date(profile.createdAt).toLocaleDateString('fr-FR')}</span>
              </button>
            ))}
          </div>
          {selected && <section className="profile-form">
            <label>PIN Nutri-Local de {selected.name}<input type="password" inputMode="numeric" autoComplete="current-password" maxLength={6} value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => { if (e.key === 'Enter') void unlock(); }} placeholder="6 chiffres" /></label>
            <button type="button" className="primary-button wide" disabled={busy || pin.length !== 6} onClick={() => void unlock()}>{busy ? 'Vérification…' : 'Déverrouiller mon profil'}</button>
            <p className="profile-security-note">Attention : ce PIN protège uniquement l’accès au profil sur cet appareil. Ne saisis jamais ici le mot de passe de ta messagerie, de ta banque ou d’un autre compte. Utilise un code différent et réservé à Nutri-Local.</p>
          </section>}
          <button type="button" className="profile-link" onClick={() => { setMode('create'); setError(''); setPin(''); }}>+ Créer un autre profil sur cet appareil</button>
        </>
      ) : (
        <>
          <div className="profile-heading"><h1>{profiles.length ? 'Créer un profil' : 'Créer ton profil'}</h1><p>{profiles.length ? 'Ce profil aura sa propre bibliothèque, ses repas et ses statistiques sur cet appareil.' : 'Tes données déjà enregistrées seront conservées dans ton premier profil.'}</p></div>
          <section className="profile-form">
            <label>Pseudonyme ou identifiant<input type="text" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} placeholder="Choisis un pseudonyme ou un identifiant" autoComplete="username" /></label>
            <label>Choisis un PIN à 6 chiffres<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6 chiffres" /></label>
            <label>Confirme ton PIN<input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => { if (e.key === 'Enter') void create(); }} placeholder="Retape le même PIN" /></label>
            <p className="profile-security-note"><strong>Important — sécurité limitée :</strong> choisis un PIN unique, réservé à Nutri-Local. Ne réutilise aucun mot de passe ou code provenant de ta messagerie, de ta banque ou d’un autre compte. Le PIN verrouille l’interface, mais ne chiffre pas les données enregistrées dans le navigateur.</p>
            <button type="button" className="primary-button wide" disabled={busy || name.trim().length < 2 || pin.length !== 6 || confirmPin.length !== 6} onClick={() => void create()}>{busy ? 'Création…' : 'Créer mon profil'}</button>
          </section>
          {profiles.length > 0 && <button type="button" className="profile-link" onClick={() => { setMode('select'); setError(''); }}>← Retour aux profils</button>}
        </>
      )}
      {error && <div className="app-error profile-error" role="alert">{error}</div>}
      {loading && <p className="profile-security-note">Chargement des profils…</p>}
      <p className="profile-footer">Chaque appareil conserve ses propres profils. Aucun compte en ligne, aucune synchronisation.</p>
    </main>
  );
}
