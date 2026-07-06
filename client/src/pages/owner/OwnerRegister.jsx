import { useState } from 'react';
import BrandLogo from '../../components/ui/BrandLogo.jsx';
import { useNavigate, Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import PageLayout from '../../components/ui/PageLayout.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Input from '../../components/ui/Input.jsx';
import Button from '../../components/ui/Button.jsx';

export default function OwnerRegister() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    ownerName: '',
    email: '',
    phone: '',
    password: '',
    restaurantName: '',
    city: '',
    address: '',
  });

  const handleChange = (e) => {
    setForm((p) => ({ ...p, [e.target.name]: e.target.value }));
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { data } = await axios.post('/auth/register', {
        ownerName: form.ownerName,
        email: form.email,
        phone: form.phone,
        password: form.password,
        restaurantName: form.restaurantName,
        city: form.city || undefined,
        address: form.address || undefined,
      });
      setAuth(data.user);
      navigate('/onboarding', { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <PageLayout>
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <div className="flex justify-center"><BrandLogo size={46} showWordmark /></div>
          <p className="mt-2 text-sm text-gray-500">Create your restaurant account</p>
        </div>
        <Card>
          <h2 className="mb-4 text-xl font-semibold text-gray-900">Register</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <Alert variant="error">{error}</Alert>}
            <Input
              label="Your name"
              name="ownerName"
              value={form.ownerName}
              onChange={handleChange}
              required
            />
            <Input
              type="email"
              label="Email"
              name="email"
              value={form.email}
              onChange={handleChange}
              required
            />
            <Input
              type="tel"
              label="Phone"
              name="phone"
              value={form.phone}
              onChange={handleChange}
              required
            />
            <Input
              type="password"
              label="Password"
              name="password"
              value={form.password}
              onChange={handleChange}
              required
            />
            <Input
              label="Restaurant name"
              name="restaurantName"
              value={form.restaurantName}
              onChange={handleChange}
              required
            />
            <Input
              label="City"
              name="city"
              value={form.city}
              onChange={handleChange}
            />
            <Input
              label="Address"
              name="address"
              value={form.address}
              onChange={handleChange}
            />
            <Button type="submit" disabled={loading} loading={loading} className="w-full">
              Register
            </Button>
          </form>
          <p className="mt-4 text-center text-sm text-gray-600">
            <Link to="/login" className="font-medium text-primary-600 hover:text-primary-700">
              Already have an account? Log in
            </Link>
          </p>
        </Card>
      </div>
    </PageLayout>
  );
}
