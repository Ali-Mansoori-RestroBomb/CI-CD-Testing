import { useState } from 'react';
import BrandLogo from '../../../components/ui/BrandLogo.jsx';
import { useNavigate } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';

const SEGMENTS = [
  { id: 'restro', label: 'Restaurant', emoji: '🍛' },
  { id: 'cafe', label: 'Cafe', emoji: '☕' },
  { id: 'qsr', label: 'QSR', emoji: '🍔' },
  { id: 'cloud_kitchen', label: 'Cloud Kitchen', emoji: '🏠' },
  { id: 'bar_restro', label: 'Bar & Restaurant', emoji: '🍹' },
  { id: 'restro_hotel', label: 'Hotel Restaurant', emoji: '🏨' },
  { id: 'bar_restro_hotel', label: 'Bar & Hotel', emoji: '🥂' },
];

export default function QuickIdentity() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    restaurantName: '',
    ownerName: '',
    phone: '',
    password: '',
    segment: '',
  });

  const handleChange = (e) => {
    setForm((p) => ({ ...p, [e.target.name]: e.target.value }));
    setError('');
  };

  const handleSegmentSelect = (segmentId) => {
    setForm((p) => ({ ...p, segment: segmentId }));
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.segment) {
      setError('Please select what kind of place you run');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data } = await axios.post('/auth/register', {
        restaurantName: form.restaurantName,
        ownerName: form.ownerName,
        phone: form.phone,
        password: form.password,
        segment: form.segment,
      });
      setAuth(data.user);
      navigate('/onboarding/menu', { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <div className="flex justify-center"><BrandLogo size={72} showWordmark /></div>
          <p className="mt-3 text-gray-500">Let&apos;s get you started</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="restaurantName" className="mb-1 block text-sm font-medium text-gray-700">
              Restaurant name
            </label>
            <input
              id="restaurantName"
              name="restaurantName"
              type="text"
              required
              value={form.restaurantName}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="Sharma's Kitchen"
            />
          </div>

          <div>
            <label htmlFor="ownerName" className="mb-1 block text-sm font-medium text-gray-700">
              Your name
            </label>
            <input
              id="ownerName"
              name="ownerName"
              type="text"
              required
              value={form.ownerName}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="Raj Sharma"
            />
          </div>

          <div>
            <label htmlFor="phone" className="mb-1 block text-sm font-medium text-gray-700">
              Phone <span className="text-gray-400">(this is your login)</span>
            </label>
            <input
              id="phone"
              name="phone"
              type="tel"
              required
              value={form.phone}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="98765 43210"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-sm font-medium text-gray-700">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={6}
              value={form.password}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="Min 6 characters"
            />
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-gray-700">What kind of place?</p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {SEGMENTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleSegmentSelect(s.id)}
                  className={`flex flex-col items-center gap-1 rounded-xl border-2 px-2 py-3 text-center transition active:scale-[0.97] ${
                    form.segment === s.id
                      ? 'border-primary-600 bg-primary-50 text-primary-900'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                  }`}
                >
                  <span className="text-2xl">{s.emoji}</span>
                  <span className="text-xs font-semibold leading-tight">{s.label}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
          >
            {loading ? 'Creating...' : 'Create my restaurant →'}
          </button>

          <p className="text-center text-sm text-gray-500">
            Already have an account?{' '}
            <a href="/login" className="font-medium text-primary-600 hover:text-primary-700">
              Log in
            </a>
          </p>
        </form>
      </div>
    </div>
  );
}
