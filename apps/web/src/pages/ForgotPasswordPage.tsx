import { useMutation } from '@apollo/client';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { errorMessage } from '../errors';
import { REQUEST_PASSWORD_RESET } from '../graphql/auth';

/** Asks for a reset link (A108). It says the same thing whether or not the email has an account. */
export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [requestReset, { loading, error }] = useMutation(REQUEST_PASSWORD_RESET);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    try {
      await requestReset({ variables: { email: address } });
      setSentTo(address);
    } catch {
      // Shown below from the mutation's own error state.
    }
  }

  return (
    <AuthLayout>
      <div className="auth__mode">
        {sentTo ? (
          <div role="status">
            <h1>Check your email</h1>
            <p>
              If <strong>{sentTo}</strong> has a Bellwether account, a link to choose a new password
              is on its way. It works once, for an hour.
            </p>
            <p className="muted">Nothing after a few minutes? Check your spam folder.</p>
          </div>
        ) : (
          <>
            <h1>Reset your password</h1>
            <p className="muted">We’ll email you a link to choose a new one.</p>
            <form className="form auth-form" onSubmit={handleSubmit} aria-label="Reset password">
              <label>
                Email
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                />
              </label>
              {error && (
                <p className="error" role="alert">
                  {errorMessage(error)}
                </p>
              )}
              <button type="submit" disabled={loading} className="auth-form__submit">
                Email me a link
              </button>
            </form>
          </>
        )}
        <p className="auth__switch">
          <Link to="/login">Back to log in</Link>
        </p>
      </div>
    </AuthLayout>
  );
}
