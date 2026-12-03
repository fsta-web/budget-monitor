import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import type { Me } from '../../shared/types';

export function ChangePasswordPage({ me, onDone, forced }: { me: Me; onDone: (m: Me | null) => void; forced?: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (next !== again) return setError('The two new passwords are not the same');
    if (next.length < 10) return setError('New password must be at least 10 characters');
    setBusy(true);
    try {
      const m = await api.post<Me>('/api/auth/password', { current, next });
      setDone(true);
      setCurrent(''); setNext(''); setAgain('');
      onDone(m);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const signOut = async () => { try { await api.post('/api/auth/logout'); } finally { onDone(null); } };

  const form = (
    <form className={forced ? 'login-card' : 'card narrow'} onSubmit={submit}>
      <h1 className={forced ? '' : 'h2'}>{forced ? 'Set your own password' : 'Change password'}</h1>
      {forced && <p className="muted">Hello {me.displayName}. Your account has a temporary password. Choose a new one (at least 10 characters) to continue.</p>}
      <label className="field"><span>{forced ? 'Temporary password' : 'Current password'}</span>
        <input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />
      </label>
      <label className="field"><span>New password</span>
        <input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required minLength={10} />
      </label>
      <label className="field"><span>New password again</span>
        <input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required minLength={10} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      {done && !forced && <p className="ok" role="status">Password changed. Other devices were signed out.</p>}
      <div className="row gap">
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save new password'}</button>
        {forced && <button type="button" className="btn" onClick={signOut}>Sign out</button>}
      </div>
    </form>
  );
  return forced ? <div className="login-page">{form}</div> : <div className="page">{form}</div>;
}
