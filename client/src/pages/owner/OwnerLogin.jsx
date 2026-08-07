import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import BrandLogo from '../../components/ui/BrandLogo.jsx';

/**
 * Sign-in for owners and team members.
 *
 * Three things shape this screen:
 *
 *  • ONE identity field. The server resolves an owner by email or phone, and a
 *    team member by either too. Asking which kind it is would be asking the
 *    user to know something the server works out on its own.
 *  • NO "Log in as" role chips. They used to gate the lookup, and the label
 *    people picked had to match the account or they were turned away. The role
 *    comes from the account now, so a control that changes nothing is one more
 *    thing to get wrong.
 *  • NO sign-up link. Restaurants are provisioned by RestroBomb, and team
 *    logins are created by the owner on the Team page. A "New restaurant"
 *    button led somewhere nobody should be going.
 */
export default function OwnerLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const setAuth = useAuthStore((s) => s.setAuth);
  const setGroupSession = useAuthStore((s) => s.setGroupSession);

  const [identity, setIdentity] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resetSuccess, setResetSuccess] = useState(false);
  const identityRef = useRef(null);

  useEffect(() => {
    if (location.search === '?reset=success') {
      setResetSuccess(true);
      navigate('/login', { replace: true });
    }
  }, [location.search, navigate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { data } = await axios.post('/auth/login', { email: identity.trim(), password });
      if (data.kind === 'group') {
        setGroupSession(data.user);
        navigate('/group', { replace: true });
        return;
      }
      setAuth(data.user);
      const role = data.user.role;
      if (role === 'kitchen') navigate('/kitchen', { replace: true });
      else if (role === 'cashier') navigate('/tables', { replace: true });
      else if (role === 'captain') navigate('/captain', { replace: true });
      // OwnerLayout bounces an accountant off anything but reports and expenses,
      // so /dashboard would only cause an immediate second redirect.
      else if (role === 'accountant') navigate('/reports/pnl', { replace: true });
      else navigate('/dashboard', { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Could not sign you in. Please try again.');
      // Send them back to the field they need to correct.
      identityRef.current?.focus();
    } finally {
      setLoading(false);
    }
  };

  const field =
    'w-full min-h-[48px] rounded-xl border border-gray-300 bg-white px-4 text-base text-gray-900 ' +
    'placeholder:text-gray-400 focus:border-primary-600 focus:outline-none focus:ring-2 ' +
    'focus:ring-primary-600/25 motion-safe:transition';

  return (
    <div className="flex min-h-dvh flex-col lg:flex-row">
      {/*
        The brand panel is the logo's own tile colour, so the cream lockup sits
        on it exactly as drawn rather than being recoloured onto white.
        Desktop only — on a phone it would push the form below the fold.
      */}
      <div className="hidden bg-[#111] lg:flex lg:w-[45%] lg:flex-col lg:justify-between lg:p-12">
        <BrandLogo size={132} showWordmark tone="cream" />
        <div>
          <p className="max-w-sm text-2xl font-semibold leading-snug text-[#FBF4E2]">
            Every table, every order, every rupee — in one place.
          </p>
          <p className="mt-3 max-w-sm text-sm leading-relaxed text-[#FBF4E2]/60">
            Sign in to your counter, kitchen or back office.
          </p>
        </div>
        <p className="text-xs text-[#FBF4E2]/40">© {new Date().getFullYear()} RestroBomb</p>
      </div>

      <div className="flex flex-1 items-center justify-center bg-gray-50 p-6 sm:p-10">
        <div className="w-full max-w-sm">
          {/* On a phone the panel is hidden, so the mark has to appear here. */}
          <div className="mb-8 lg:hidden">
            <BrandLogo size={72} showWordmark />
          </div>

          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Log in</h1>
          <p className="mt-1.5 text-sm text-gray-500">
            Use the email or phone number your account was set up with.
          </p>

          {resetSuccess && (
            <p
              role="status"
              className="mt-6 rounded-xl border border-success-500/30 bg-success-50 px-4 py-3 text-sm text-success-700"
            >
              Password changed. You can sign in with it now.
            </p>
          )}

          <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
            {/*
              role="alert" so a screen reader announces the failure without the
              user having to go looking for it.
            */}
            {error && (
              <p
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-danger-500/30 bg-danger-50 px-4 py-3 text-sm text-danger-700"
              >
                <svg
                  className="mt-0.5 h-4 w-4 shrink-0"
                  viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                  strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" />
                </svg>
                {error}
              </p>
            )}

            <div>
              <label htmlFor="identity" className="mb-1.5 block text-sm font-medium text-gray-700">
                Email or phone
              </label>
              {/*
                Deliberately type="text". As type="email" the browser's own
                validation refused to submit anything without an "@", so owners
                who signed up by phone could not get past this field at all.
              */}
              <input
                id="identity"
                ref={identityRef}
                name="identity"
                type="text"
                inputMode="email"
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck="false"
                required
                autoFocus
                value={identity}
                onChange={(e) => setIdentity(e.target.value)}
                placeholder="you@example.com or 9876543210"
                className={field}
              />
            </div>

            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-medium text-gray-700">
                Password
              </label>
              <div className="relative">
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className={`${field} pr-12`}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  aria-pressed={showPassword}
                  className="absolute inset-y-0 right-0 flex w-12 items-center justify-center rounded-r-xl text-gray-400 hover:text-gray-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/40"
                >
                  {showPassword ? (
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M9.88 9.88a3 3 0 104.24 4.24" />
                      <path d="M10.73 5.08A10.43 10.43 0 0112 5c7 0 10 7 10 7a13.16 13.16 0 01-1.67 2.68" />
                      <path d="M6.61 6.61A13.526 13.526 0 002 12s3 7 10 7a9.74 9.74 0 005.39-1.61" />
                      <path d="M2 2l20 20" />
                    </svg>
                  ) : (
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" />
                      <circle cx="12" cy="12" r="3" />
                    </svg>
                  )}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 text-base font-semibold text-white hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/40 focus-visible:ring-offset-2 disabled:opacity-60 motion-safe:transition"
            >
              {loading && (
                <svg className="h-4 w-4 motion-safe:animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" opacity="0.25" />
                  <path d="M22 12a10 10 0 00-10-10" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                </svg>
              )}
              {loading ? 'Signing in…' : 'Log in'}
            </button>
          </form>

          <div className="mt-6 space-y-4 text-sm">
            <Link
              to="/forgot-password"
              className="inline-block font-medium text-primary-700 hover:underline"
            >
              Forgot password?
            </Link>
            {/*
              Replaces the old "New restaurant" link. Someone who lands here
              without an account needs to know who makes one, not a dead end.
            */}
            <p className="border-t border-gray-200 pt-4 text-gray-500">
              Team logins are created by your restaurant owner on the Team page.
              To open a new restaurant on RestroBomb,{' '}
              <a href="mailto:support@restrobomb.com" className="font-medium text-gray-700 hover:underline">
                talk to us
              </a>
              .
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
