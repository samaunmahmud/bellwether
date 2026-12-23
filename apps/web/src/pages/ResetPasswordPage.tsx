import { useMutation } from '@apollo/client';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { MIN_PASSWORD_LENGTH, PasswordField } from '../components/PasswordField';
import { errorMessage } from '../errors';
import { ME_QUERY, RESET_PASSWORD } from '../graphql/auth';

/** Where the emailed link lands (A108). The token is after the #, so it never reaches a server log. */
export function ResetPasswordPage() {
  const navigate = useNavigate();
  const { hash } = useLocation();
  const [token] = useState(() => new URLSearchParams(hash.slice(1)).get('token'));
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  // The reset ends every session, including one in this browser.
  const [resetPassword, { loading }] = useMutation(RESET_PASSWORD, {
    refetchQueries: [{ query: ME_QUERY }],
  });

  // Take the token out of the address bar and the browser's history.
  useEffect(() => {
    if (hash) navigate('/reset-password', { replace: true });
  }, [hash, navigate]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters`);
      return;
    }
    setError(null);
    try {
      await resetPassword({ variables: { token, password } });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <AuthLayout>
      <div className="auth__mode">
        {done ? (
          <div role="status">
            <h1>Password changed</h1>
            <p>You’ve been logged out everywhere. Log in with your new password.</p>
            <p className="auth__switch">
              <Link to="/login">Log in</Link>
            </p>
          </div>
        ) : !token ? (
          <>
            <h1>This link isn’t complete</h1>
            <p>Open the link from your email again, or ask for a new one.</p>
          </>
        ) : (
          <>
            <h1>Choose a new password</h1>
            <p className="muted">This logs you out on every device.</p>
            <form
              className="form auth-form"
              onSubmit={handleSubmit}
              aria-label="Choose a new password"
            >
              <PasswordField value={password} onChange={setPassword} isNew label="New password" />
              {error && (
                <p className="error" role="alert">
                  {error}
                </p>
              )}
              <button type="submit" disabled={loading} className="auth-form__submit">
                Change password
              </button>
            </form>
          </>
        )}
        {!done && (
          <p className="auth__switch">
            <Link to="/forgot-password">Ask for a new link</Link>
          </p>
        )}
      </div>
    </AuthLayout>
  );
}
