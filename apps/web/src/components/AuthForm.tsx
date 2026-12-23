import { useState, type FormEvent } from 'react';
import { errorMessage } from '../errors';
import { MIN_PASSWORD_LENGTH, PasswordField } from './PasswordField';

export interface Credentials {
  email: string;
  password: string;
}

interface Props {
  mode: 'login' | 'signup';
  onSubmit: (credentials: Credentials) => Promise<unknown>;
}

export function AuthForm({ mode, onSubmit }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Bumped on each error so the shake animation replays.
  const [attempt, setAttempt] = useState(0);
  const signingUp = mode === 'signup';

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (signingUp && password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters`);
      setAttempt((n) => n + 1);
      return;
    }
    setError(null);
    setBusy(true);
    try {
      await onSubmit({ email: email.trim(), password });
    } catch (err) {
      setError(errorMessage(err));
      setAttempt((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      key={attempt}
      className={`form auth-form${error ? ' auth-form--error' : ''}`}
      onSubmit={handleSubmit}
      aria-label={signingUp ? 'Sign up' : 'Log in'}
    >
      <label>
        Email
        <input
          type="email"
          autoComplete="email"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
          required
        />
      </label>

      <PasswordField value={password} onChange={setPassword} isNew={signingUp} />

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy} className="auth-form__submit">
        {busy && <span className="spinner" aria-hidden="true" />}
        {signingUp ? 'Create account' : 'Log in'}
      </button>
    </form>
  );
}
