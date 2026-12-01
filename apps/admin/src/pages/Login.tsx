import { useState, type FormEvent } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { AdminLoginRequestSchema } from '@fitbro/shared';
import { ApiError } from '../auth/api.js';
import { useAuth } from '../auth/AuthContext.js';
import { Icon } from '../components/Icon.js';
import { ThemeSwitch } from '../components/ThemeSwitch.js';

export function Login() {
  const { user, login, idleLoggedOut } = useAuth();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (user) {
    const from = (location.state as { from?: string } | null)?.from ?? '/';
    return <Navigate to={from} replace />;
  }

  const onSubmit = async (e: FormEvent): Promise<void> => {
    e.preventDefault();
    setError(null);
    const parsed = AdminLoginRequestSchema.safeParse({
      email,
      password,
      ...(mfaCode.trim() ? { mfaCode: mfaCode.trim() } : {}),
    });
    if (!parsed.success) {
      setError('Enter a valid email, password, and a 6-digit authentication code if you have one.');
      return;
    }
    setSubmitting(true);
    try {
      await login(parsed.data);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'MFA_REQUIRED') setError('Enter your 6-digit authentication code.');
      else if (err instanceof ApiError && err.status === 429) setError('Too many attempts. Try again in a minute.');
      else setError('Invalid credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login">
      <ThemeSwitch className="login-theme" />
      <aside className="login-art" aria-hidden="true">
        <div className="brand">
          <div className="brand-mark">
            <Icon name="steps" size={20} />
          </div>
          <div className="brand-name">
            Fit<b>Bro</b>
          </div>
        </div>
        <div>
          <h2>
            Every step your community takes, <em>in one place.</em>
          </h2>
          <p>Monitor activity, keep rewards flowing and keep the leaderboard honest.</p>
        </div>
        <div className="login-points">
          <div>
            <span>
              <Icon name="activity" size={16} />
            </span>
            Live activity and coin economy metrics
          </div>
          <div>
            <span>
              <Icon name="shield" size={16} />
            </span>
            Fraud review queue with full audit trail
          </div>
          <div>
            <span>
              <Icon name="rewards" size={16} />
            </span>
            Rewards, stock and redemption fulfilment
          </div>
        </div>
      </aside>
      <main className="login-form">
        <div>
          <div>
            <h1>FitBro Admin</h1>
          </div>
          <p className="sub">Sign in with your administrator account.</p>
          {idleLoggedOut && <p role="status">You were signed out after 15 minutes of inactivity.</p>}
          <form onSubmit={(e) => void onSubmit(e)}>
            <label>
              Email
              <input
                type="email"
                autoComplete="username"
                placeholder="you@company.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <label>
              Password
              <input
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </label>
            <label>
              Authentication code
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6-digit code (if MFA is enabled)"
                maxLength={6}
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
              />
            </label>
            {error && <p role="alert">{error}</p>}
            <button type="submit" disabled={submitting}>
              {submitting ? 'Signing in…' : 'Sign in'}
            </button>
          </form>
        </div>
      </main>
    </div>
  );
}
