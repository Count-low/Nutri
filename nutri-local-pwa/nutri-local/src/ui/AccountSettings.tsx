import { useEffect, useState } from 'react';

export function AccountSettings({
  email,
  pseudonym,
  onSave,
}: {
  email: string;
  pseudonym: string;
  onSave: (nextPseudonym: string) => Promise<void>;
}) {
  const [name, setName] = useState(pseudonym);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => setName(pseudonym), [pseudonym]);

  const save = async () => {
    const next = name.trim();
    if (next.length < 2 || next.length > 32) {
      setError('Le pseudonyme doit contenir entre 2 et 32 caractères.');
      return;
    }
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await onSave(next);
      setName(next);
      setMessage('Pseudonyme mis à jour.');
    } catch (e) {
      const raw = e instanceof Error ? e.message : String(e);
      setError(/duplicate|unique|profiles_pseudonym_ci_unique/i.test(raw)
        ? 'Ce pseudonyme est déjà utilisé. Choisis-en un autre.'
        : raw);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel account-settings">
      <h2>Mon compte</h2>
      <div className="account-email"><span>Adresse e-mail de connexion</span><b>{email || 'Non disponible'}</b></div>
      <label>Pseudonyme affiché dans Nutri-Local
        <input type="text" value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={32} autoComplete="nickname" />
      </label>
      <button type="button" className="primary-button wide" disabled={busy || name.trim() === pseudonym} onClick={() => void save()}>
        {busy ? 'Enregistrement…' : 'Enregistrer mon pseudonyme'}
      </button>
      {error && <p className="auth-error" role="alert">{error}</p>}
      {message && <p className="auth-success" role="status">{message}</p>}
      <p className="hint">Ton pseudonyme est indépendant de ton adresse e-mail. Il peut être modifié sans changer ton identifiant de connexion.</p>
    </section>
  );
}
