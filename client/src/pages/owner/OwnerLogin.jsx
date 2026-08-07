import { useState, useEffect } from 'react';
import BrandLogo from '../../components/ui/BrandLogo.jsx';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import PageLayout from '../../components/ui/PageLayout.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Input from '../../components/ui/Input.jsx';
import Button from '../../components/ui/Button.jsx';

export default function OwnerLogin() {
  const navigate = useNavigate();
  const location = useLocation();
  const setAuth = useAuthStore((s) => s.setAuth);
  const setGroupSession = useAuthStore((s) => s.setGroupSession);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('owner');
  const [resetSuccess, setResetSuccess] = useState(false);
  const ROLE_OPTIONS = [
    { value: 'owner', label: 'Owner' },
    { value: 'manager', label: 'Manager' },
    { value: 'supervisor', label: 'Supervisor' },
    { value: 'kitchen', label: 'Kitchen' },
    { value: 'cashier', label: 'Cashier' },
    // Both roles are creatable on the Team page and fully routed in OwnerLayout,
    // but were missing here — so they could be created and never signed in as (#29).
    { value: 'captain', label: 'Captain' },
    { value: 'accountant', label: 'Accountant' },
  ];

  useEffect(() => {
    if (location.search === '?reset=success') {
      setResetSuccess(true);
      navigate('/login', { replace: true });
    }
  }, [location.search, navigate]);

  // The same email + password opens an account at more than one branch of a
  // chain, so the server asked which one. It sent these only AFTER the password
  // matched, so showing them discloses nothing a stranger could have obtained.
  const [branches, setBranches] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    signIn();
  };

  const signIn = async (restaurantId) => {
    setError('');
    setLoading(true);
    try {
      const { data } = await axios.post('/auth/login', {
        email, password, role, ...(restaurantId ? { restaurantId } : {}),
      });
      if (data.needsBranch) {
        setBranches(data.branches);
        return;
      }
      if (data.kind === 'group') {
        setGroupSession(data.user);
        navigate('/group', { replace: true });
        return;
      }
      setAuth(data.user);
      if (data.user.role === 'kitchen') {
        navigate('/kitchen', { replace: true });
      } else if (data.user.role === 'cashier') {
        navigate('/tables', { replace: true });
      } else if (data.user.role === 'captain') {
        navigate('/captain', { replace: true });
      } else if (data.user.role === 'accountant') {
        // OwnerLayout bounces accountants off anything but reports/expenses, so
        // sending them to /dashboard would just cause an immediate redirect.
        navigate('/reports/pnl', { replace: true });
      } else if (data.user.role === 'owner') {
        navigate('/dashboard', { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      setError(err.response?.data?.error || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageLayout>
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="flex justify-center"><BrandLogo size={46} showWordmark /></div>
          <p className="mt-2 text-sm text-gray-500">Restaurant login</p>
        </div>
        {branches ? (
          <Card className="!rounded-2xl shadow-lg">
            <h2 className="text-xl font-semibold text-gray-900">Which branch?</h2>
            <p className="mt-1 text-sm text-gray-500">
              This login works at more than one branch. Pick the one you are signing in to.
            </p>
            {error && <Alert variant="error" className="mt-4">{error}</Alert>}
            <ul className="mt-4 space-y-2">
              {branches.map((b) => (
                <li key={b.restaurantId}>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => signIn(b.restaurantId)}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border border-gray-300 px-4 py-3 text-left transition hover:border-primary-500 hover:bg-primary-50 disabled:opacity-50"
                  >
                    <span>
                      <span className="block text-sm font-semibold text-gray-900">{b.name}</span>
                      <span className="block text-xs capitalize text-gray-500">{b.role}</span>
                    </span>
                    <svg
                      className="h-4 w-4 shrink-0 text-gray-400"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M9 18l6-6-6-6" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => { setBranches(null); setError(''); }}
              className="mt-4 text-sm font-medium text-gray-500 hover:underline"
            >
              Use a different account
            </button>
          </Card>
        ) : (
        <Card className="!rounded-2xl shadow-lg">
          <h2 className="mb-4 text-xl font-semibold text-gray-900">Log in</h2>
          <div className="mb-4">
            <label className="mb-2 block text-sm font-medium text-gray-700">Log in as</label>
            <p className="mb-2 text-xs text-gray-500">
              Owners can sign in with email or phone. Team accounts use email only. Wrong &ldquo;Log in as&rdquo; tab no
              longer blocks sign-in.
            </p>
            <div className="flex flex-wrap gap-2">
              {ROLE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setRole(opt.value)}
                  className={`rounded-lg border px-3 py-2 text-sm font-medium ${
                    role === opt.value
                      ? 'border-primary-600 bg-primary-50 text-primary-700'
                      : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          {resetSuccess && (
            <Alert variant="success" className="mb-4">
              Password reset successfully. You can now log in.
            </Alert>
          )}
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && (
              <Alert variant="error">{error}</Alert>
            )}
            {/* Deliberately NOT type="email". The server accepts an owner's
                phone here, but the browser's own validation refuses to submit
                anything without an "@" — so owners who signed up by phone could
                not get past this field at all. */}
            <Input
              type="text"
              inputMode="email"
              label="Email or phone"
              placeholder="you@example.com or 9876543210"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="username"
            />
            <Input
              type="password"
              label="Password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
            />
            <Button type="submit" disabled={loading} loading={loading} className="w-full">
              Log in
            </Button>
            <p className="mt-4 text-center text-sm text-gray-600">
              <Link to="/forgot-password" className="font-medium text-primary-600 hover:underline">
                Forgot password?
              </Link>
              {' · '}
              <Link to="/register" className="font-medium text-primary-600 hover:underline">
                New restaurant
              </Link>
            </p>
          </form>
        </Card>
        )}
      </div>
    </PageLayout>
  );
}
