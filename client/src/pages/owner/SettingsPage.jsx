import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import Card from '../../components/ui/Card.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Button from '../../components/ui/Button.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';

const SEGMENTS = [
  { value: 'cafe', label: 'Cafe', desc: 'Counter service, simple menu', emoji: '☕' },
  { value: 'cloud_kitchen', label: 'Cloud Kitchen', desc: 'Delivery only, no tables', emoji: '🏠' },
  { value: 'restro', label: 'Restaurant', desc: 'Full table service, multi-course', emoji: '🍽️' },
  { value: 'restro_hotel', label: 'Restaurant + Hotel', desc: 'Hotel dining + rooms', emoji: '🏨' },
  { value: 'bar_restro', label: 'Bar + Restaurant', desc: 'Bar and food', emoji: '🍺' },
  { value: 'other', label: 'Other', desc: 'Custom setup', emoji: '📦' },
];

export default function SettingsPage() {
  const restaurant = useRestaurant();
  const [segment, setSegment] = useState(restaurant?.segment || '');
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (restaurant?.segment) setSegment(restaurant.segment);
  }, [restaurant?.segment]);

  const dirty = segment !== (restaurant?.segment || '');

  const handleSave = () => {
    setError('');
    setSuccess('');
    setSaving(true);
    const payload = { segment };
    if (segment === 'cafe') {
      payload.settings = { takeawayEnabled: true };
    }
    if (segment === 'cloud_kitchen') {
      payload.settings = { ...(payload.settings || {}), deliveryEnabled: true };
    }
    axios
      .patch('/restaurants/me', payload)
      .then(() => {
        setSuccess('Segment updated. Reload to see the updated navigation and labels.');
        setTimeout(() => window.location.reload(), 1200);
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to update'))
      .finally(() => setSaving(false));
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Settings" description="General configuration for your place" />

      {error && <Alert variant="error" className="mb-4">{error}</Alert>}
      {success && <Alert variant="success" className="mb-4">{success}</Alert>}

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Business type</h2>
        <p className="mb-4 text-sm text-gray-500">
          This controls the language, navigation, and features you see across your dashboard.
          Switching type will rename pages, show or hide sections, and adjust the default workflow.
        </p>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {SEGMENTS.map(({ value, label, desc, emoji }) => (
            <button
              key={value}
              type="button"
              onClick={() => { setSegment(value); setSuccess(''); }}
              className={`rounded-xl border-2 p-4 text-left transition ${
                segment === value
                  ? 'border-primary-500 bg-primary-50 ring-2 ring-primary-200'
                  : 'border-gray-200 hover:border-gray-300'
              }`}
            >
              <span className="text-2xl">{emoji}</span>
              <p className="mt-1.5 font-semibold text-gray-900">{label}</p>
              <p className="text-xs text-gray-500">{desc}</p>
            </button>
          ))}
        </div>

        {dirty && (
          <div className="mt-4 flex items-center gap-3">
            <Button onClick={handleSave} disabled={saving} loading={saving}>
              Save segment
            </Button>
            <Button variant="ghost" onClick={() => setSegment(restaurant?.segment || '')}>
              Cancel
            </Button>
          </div>
        )}
      </Card>

      <Card>
        <h2 className="mb-1 text-lg font-semibold text-gray-900">Current plan</h2>
        <p className="text-sm text-gray-500">
          {restaurant?.plan?.tier ? `${restaurant.plan.tier.charAt(0).toUpperCase()}${restaurant.plan.tier.slice(1)}` : 'Unknown'}
          {restaurant?.plan?.isActive === false && ' (inactive)'}
        </p>
      </Card>
    </div>
  );
}
