import { useState } from 'react';
import BrandLogo from '../../components/ui/BrandLogo.jsx';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import PageLayout from '../../components/ui/PageLayout.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Input from '../../components/ui/Input.jsx';
import Button from '../../components/ui/Button.jsx';

export default function SuperadminLogin() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { data } = await axios.post('/auth/superadmin/login', {
        username,
        password,
      });
      setAuth(data.user);

      if (data.mustChangePassword) {
        navigate('/superadmin/change-password', { replace: true });
      } else {
        navigate('/superadmin', { replace: true });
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
          <div className="flex items-center justify-center gap-2">
            <BrandLogo size={46} showWordmark />
            <span className="rounded-md bg-gray-900 px-2 py-0.5 text-xs font-bold uppercase tracking-wide text-white">Admin</span>
          </div>
          <p className="mt-2 text-sm text-gray-500">Super admin login</p>
        </div>
        <Card>
          <h2 className="mb-4 text-xl font-semibold text-gray-900">Log in</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <Alert variant="error">{error}</Alert>}
            <Input
              type="text"
              label="Username"
              placeholder="Username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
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
          </form>
        </Card>
      </div>
    </PageLayout>
  );
}
