import { useState, type FormEvent } from 'react';
import { appRedirectUrl, supabase } from '../data/supabaseClient.ts';

type Mode = 'login' | 'signup' | 'forgot' | 'reset';

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/invalid login credentials/i.test(message)) return 'Adresse e-mail ou mot de passe incorrect.';
  if (/user already registered/i.test(message)) return 'Cette adresse e-mail possède déjà un compte. Connecte-toi plutôt.';
  if (/password should be at least/i.test(message)) return 'Le mot de passe est trop court.';
  if (/email not confirmed/i.test(message)) return 'Ton adresse e-mail n’est pas encore confirmée. Consulte le message envoyé par Supabase.';
  if (/rate limit|too many requests/i.test(message)) return 'Trop de tentatives. Attends quelques minutes avant de réessayer.';
  if (/already registered|already been registered/i.test(message)) return 'Cette adresse e-mail est déjà utilisée.';
  if (/duplicate key|profiles_pseudonym_ci_unique/i.test(message)) return 'Ce pseudonyme est déjà utilisé. Choisis-en un autre.';
  return message;
}

export function AuthScreen({ recovery = false, onRecoveryDone }: { recovery?: boolean; onRecoveryDone: () => void }) {
  const [mode, setMode] = useState<Mode>(recovery ? 'reset' : 'login');
  const [email, setEmail] = useState('');
  const [pseudonym, setPseudonym] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const changeMode = (next: Mode) => {
    setMode(next);
    setPassword('');
    setConfirmPassword('');
    setMessage('');
    setError('');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const normalizedEmail = email.trim().toLowerCase();
      if (mode === 'signup') {
        const name = pseudonym.trim();
        if (name.length < 2 || name.length > 32) throw new Error('Le pseudonyme doit contenir entre 2 et 32 caractères.');
        if (password.length < 10) throw new Error('Choisis un mot de passe d’au moins 10 caractères.');
        if (password !== confirmPassword) throw new Error('Les deux mots de passe ne correspondent pas.');
        const { data, error: authError } = await supabase.auth.signUp({
          email: normalizedEmail,
          password,
          options: { data: { pseudonym: name }, emailRedirectTo: appRedirectUrl() },
        });
        if (authError) throw authError;
        if (data.session) {
          setMessage('Compte créé. Connexion en cours…');
        } else {
          setMessage('Compte créé. Consulte ta boîte e-mail et clique sur le lien de confirmation pour activer ton compte.');
          changeMode('login');
          setMessage('Compte créé. Un lien de confirmation vient d’être envoyé à ton adresse e-mail.');
        }
        setPassword('');
        setConfirmPassword('');
      } else if (mode === 'login') {
        const { error: authError } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
        if (authError) throw authError;
        setPassword('');
      } else if (mode === 'forgot') {
        if (!normalizedEmail) throw new Error('Renseigne ton adresse e-mail.');
        const { error: authError } = await supabase.auth.resetPasswordForEmail(normalizedEmail, { redirectTo: appRedirectUrl() });
        if (authError) throw authError;
        setMessage('Si un compte correspond à cette adresse, un e-mail de réinitialisation vient d’être envoyé.');
      } else {
        if (password.length < 10) throw new Error('Choisis un mot de passe d’au moins 10 caractères.');
        if (password !== confirmPassword) throw new Error('Les deux mots de passe ne correspondent pas.');
        const { error: authError } = await supabase.auth.updateUser({ password });
        if (authError) throw authError;
        setMessage('Mot de passe modifié. Ton compte est à nouveau accessible.');
        setPassword('');
        setConfirmPassword('');
        onRecoveryDone();
      }
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  const isRecovery = mode === 'reset';
  const heading = isRecovery ? 'Choisir un nouveau mot de passe' : mode === 'signup' ? 'Créer mon compte' : mode === 'forgot' ? 'Réinitialiser mon mot de passe' : 'Connexion';
  const description = isRecovery
    ? 'Choisis un nouveau mot de passe personnel pour Nutri-Local.'
    : mode === 'signup'
      ? 'Ton compte te permettra de retrouver tes données sur tes différents appareils.'
      : mode === 'forgot'
        ? 'Nous t’enverrons un lien sécurisé pour choisir un nouveau mot de passe.'
        : 'Connecte-toi pour retrouver ton journal nutritionnel.';

  return (
    <main className="auth-page">
      <div className="auth-brand-mark">N</div>
      <p className="auth-eyebrow">NUTRI-LOCAL · COMPTE PERSONNEL</p>
      <section className="auth-card">
        <header className="auth-heading"><h1>{heading}</h1><p>{description}</p></header>
        <form onSubmit={(event) => void submit(event)}>
          {mode !== 'reset' && (
            <label>Adresse e-mail
              <input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="nom@exemple.fr" required />
            </label>
          )}
          {mode === 'signup' && (
            <label>Pseudonyme
              <input type="text" autoComplete="nickname" value={pseudonym} onChange={(event) => setPseudonym(event.target.value)} minLength={2} maxLength={32} placeholder="Le nom affiché dans l’application" required />
            </label>
          )}
          {mode !== 'forgot' && (
            <label>{isRecovery ? 'Nouveau mot de passe' : 'Mot de passe'}
              <input type="password" autoComplete={isRecovery || mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} minLength={10} required />
            </label>
          )}
          {(mode === 'signup' || isRecovery) && (
            <label>Confirmer le mot de passe
              <input type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={10} required />
            </label>
          )}
          {mode === 'signup' && <p className="auth-note">Utilise un mot de passe long et unique. Ne réutilise jamais celui de ta messagerie, de ta banque ou d’un autre service.</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          {message && <p className="auth-success" role="status">{message}</p>}
          <button type="submit" className="primary-button wide" disabled={busy}>
            {busy ? 'Veuillez patienter…' : isRecovery ? 'Enregistrer le nouveau mot de passe' : mode === 'signup' ? 'Créer mon compte' : mode === 'forgot' ? 'Envoyer le lien' : 'Me connecter'}
          </button>
        </form>
        {!recovery && mode === 'login' && <button className="auth-link" type="button" onClick={() => changeMode('forgot')}>Mot de passe oublié ?</button>}
        {!recovery && mode === 'login' && <button className="auth-link" type="button" onClick={() => changeMode('signup')}>Créer un compte</button>}
        {!recovery && mode !== 'login' && <button className="auth-link" type="button" onClick={() => changeMode('login')}>← Retour à la connexion</button>}
        {recovery && <p className="auth-note">Tu es dans le parcours sécurisé de récupération du compte. Choisis un nouveau mot de passe pour continuer.</p>}
      </section>
      <p className="auth-footer">Tes données nutritionnelles sont privées et accessibles uniquement depuis ton compte.</p>
    </main>
  );
}
