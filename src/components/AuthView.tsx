import { useState } from 'react';
import { ShieldCheck, Lock, UserPlus, LogIn } from 'lucide-react';
import type { AuthStatus, PublicUser, RoomSnapshot } from '../shared/types';

interface AuthSuccessPayload {
  sessionToken: string;
  user: PublicUser;
  snapshot: RoomSnapshot;
}

interface AuthViewProps {
  authStatus: AuthStatus;
  onAuthenticated: (payload: AuthSuccessPayload) => void;
  onRefreshAuthStatus?: () => Promise<void>;
}

export function AuthView({ authStatus, onAuthenticated, onRefreshAuthStatus }: AuthViewProps) {
  const isBootstrap = authStatus.needsAdminSetup;
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const activeMode = isBootstrap ? 'bootstrap' : mode;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (activeMode === 'bootstrap' || activeMode === 'register') {
      if (!name.trim()) {
        setError('Enter your name.');
        return;
      }
      if (password.length < 8) {
        setError('Password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint =
        activeMode === 'bootstrap'
          ? '/api/auth/bootstrap-admin'
          : activeMode === 'register'
            ? '/api/auth/register'
            : '/api/auth/login';

      const payload =
        activeMode === 'login'
          ? { email: email.trim(), password }
          : { name: name.trim(), email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'DialBridge',
        },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      let data: Record<string, unknown> = {};
      try {
        data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        if ((res.status === 403 || res.status === 400) && onRefreshAuthStatus) {
          void onRefreshAuthStatus();
        }
        setError(
          typeof data.error === 'string' && data.error
            ? data.error
            : `Authentication failed (${res.status}).`
        );
        setSubmitting(false);
        return;
      }

      onAuthenticated({
        sessionToken: String(data.sessionToken || ''),
        user: data.user as PublicUser,
        snapshot: data.snapshot as RoomSnapshot,
      });
    } catch {
      setError('Could not reach the DialBridge server. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center space-y-1.5">
          <p className="font-display text-2xl font-bold tracking-tight text-slate-900">
            DialBridge
          </p>
          <p className="text-sm text-slate-600">
            {isBootstrap
              ? 'First-run setup — claim the Master Admin account'
              : 'Private Android SIM call controller with isolated user workspaces'}
          </p>
        </div>

        <section className="bg-white border border-slate-200 rounded-xl p-6 sm:p-7 space-y-5">
          {isBootstrap ? (
            <div className="flex items-start gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <ShieldCheck className="h-5 w-5 text-slate-900 shrink-0 mt-0.5" />
              <div className="text-xs text-slate-600 leading-relaxed">
                <p className="font-semibold text-slate-900">Create Master Admin account</p>
                <p className="mt-0.5">
                  This one-time setup locks automatically once saved. You can also override it anytime with <span className="font-mono">MASTER_ADMIN_PASSWORD</span> in server secrets.
                </p>
              </div>
            </div>
          ) : (
            authStatus.allowSelfRegistration && (
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                  }}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('register');
                    setError('');
                  }}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors ${
                    mode === 'register'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Create Account
                </button>
              </div>
            )
          )}

          {error && (
            <p
              role="alert"
              className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
            >
              {error}
            </p>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {(activeMode === 'bootstrap' || activeMode === 'register') && (
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Full name</span>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Sharma"
                  autoComplete="name"
                  className="mt-1 w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>
            )}

            <label className="block">
              <span className="text-xs font-medium text-slate-700">Email address</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className="mt-1 w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-700">Password</span>
              <input
                type="password"
                required
                minLength={activeMode === 'login' ? 1 : 8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={activeMode === 'login' ? 'Enter password' : 'Minimum 8 characters'}
                autoComplete={activeMode === 'login' ? 'current-password' : 'new-password'}
                className="mt-1 w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </label>

            {(activeMode === 'bootstrap' || activeMode === 'register') && (
              <label className="block">
                <span className="text-xs font-medium text-slate-700">Confirm password</span>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter password"
                  autoComplete="new-password"
                  className="mt-1 w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors"
            >
              {activeMode === 'bootstrap' ? (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>{submitting ? 'Setting up...' : 'Claim Master Admin'}</span>
                </>
              ) : activeMode === 'register' ? (
                <>
                  <UserPlus className="h-4 w-4" />
                  <span>{submitting ? 'Creating...' : 'Create Account'}</span>
                </>
              ) : (
                <>
                  <LogIn className="h-4 w-4" />
                  <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
                </>
              )}
            </button>
          </form>

          {!isBootstrap && !authStatus.allowSelfRegistration && (
            <div className="flex items-center gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>New sign-ups are closed. Ask your Master Admin to create your login.</span>
            </div>
          )}
        </section>

        <p className="text-center text-xs text-slate-500">
          Every account gets its own isolated pairing room. Other logged-in users cannot view or control your paired phones.
        </p>
      </div>
    </div>
  );
}
