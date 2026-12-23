import { useId, useState, type KeyboardEvent } from 'react';
import { Icon } from './Icon';

// Matches the API rule (docs/decisions.md, A11).
export const MIN_PASSWORD_LENGTH = 10;

const STRENGTH_LABELS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'] as const;

/**
 * A rough guide to how guessable a new password is, from its length and variety. Long
 * passphrases score best. A hint for the person typing, not a security check.
 */
export function passwordStrength(password: string) {
  const label = (score: number) => ({ score, label: STRENGTH_LABELS[score]! });
  if (password.length < MIN_PASSWORD_LENGTH) return label(0);
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9\s]/].filter((r) =>
    r.test(password),
  ).length;
  if (new Set(password).size < 4) return label(1);
  if (password.length >= 16 && (/\s/.test(password) || kinds >= 3)) return label(4);
  if (password.length >= 12 && kinds >= 3) return label(3);
  if (kinds >= 2) return label(2);
  return label(1);
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  /** Choosing a password rather than entering one: shows how strong it is. */
  isNew: boolean;
  label?: string;
}

/** A password box with a show/hide button and a Caps Lock warning. */
export function PasswordField({ value, onChange, isNew, label = 'Password' }: Props) {
  const id = useId();
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const strength = passwordStrength(value);
  const checkCaps = (e: KeyboardEvent<HTMLInputElement>) =>
    setCapsLock(e.getModifierState?.('CapsLock') ?? false);

  return (
    <div className="field">
      <label htmlFor={`${id}-password`}>{label}</label>
      <div className="password-field">
        <input
          id={`${id}-password`}
          type={showPassword ? 'text' : 'password'}
          autoComplete={isNew ? 'new-password' : 'current-password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={checkCaps}
          onKeyUp={checkCaps}
          onBlur={() => setCapsLock(false)}
          aria-describedby={isNew ? `${id}-strength` : undefined}
          required
        />
        <button
          type="button"
          className="password-field__toggle"
          onClick={() => setShowPassword((v) => !v)}
          aria-label={showPassword ? 'Hide password' : 'Show password'}
          aria-pressed={showPassword}
        >
          <Icon name={showPassword ? 'eyeOff' : 'eye'} />
        </button>
      </div>
      {capsLock && (
        <p className="field__hint field__hint--warn">
          <Icon name="alert" size={16} /> Caps Lock is on
        </p>
      )}
      {isNew && (
        <div className="strength" id={`${id}-strength`} aria-live="polite">
          <div className={`strength__bar strength__bar--${strength.score}`} aria-hidden="true">
            {[1, 2, 3, 4].map((n) => (
              <span key={n} className={n <= strength.score ? 'is-on' : ''} />
            ))}
          </div>
          <span className="strength__label">
            {value ? strength.label : `At least ${MIN_PASSWORD_LENGTH} characters`}
            {value && strength.score < 3 && ' · a few words together work well'}
          </span>
        </div>
      )}
    </div>
  );
}
