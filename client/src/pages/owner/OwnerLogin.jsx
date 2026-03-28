import { useState, useEffect } from 'react';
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
  ];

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
      const { data } = await axios.post('/auth/login', { email, password, role });
      setAuth(data.token, data.user);
      if (data.user.role === 'kitchen') {
        navigate('/kitchen', { replace: true });
      } else if (data.user.role === 'cashier') {
        navigate('/tables', { replace: true });
      } else if (data.user.role === 'owner') {
        const phase = data.onboardingPhase || 'live';
        if (phase === 'menu' || phase === 'identity') {
          navigate('/onboarding/menu', { replace: true });
        } else if (phase === 'launchpad') {
          navigate('/launchpad', { replace: true });
        } else {
          navigate('/dashboard', { replace: true });
        }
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
          <h1 className="text-2xl font-bold text-gray-900">RestroBomb</h1>
          <p className="mt-1 text-sm text-gray-500">Restaurant login</p>
        </div>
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
            <Input
              type="email"
              label="Email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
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
      </div>
    </PageLayout>
  );
}
