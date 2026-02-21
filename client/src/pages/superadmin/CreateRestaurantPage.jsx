import { useState } from 'react';
import axios from '../../api/axiosInstance.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';

export default function CreateRestaurantPage() {
  const [form, setForm] = useState({
    ownerName: '',
    ownerEmail: '',
    ownerPhone: '',
    restaurantName: '',
    slug: '',
    city: '',
    address: '',
  });
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    setResult(null);
    if (!form.ownerName || !form.ownerEmail || !form.ownerPhone || !form.restaurantName) {
      setError('Owner name, email, phone and restaurant name are required.');
      return;
    }
    setLoading(true);
    axios
      .post('/superadmin/restaurants', {
        owner: {
          name: form.ownerName,
          email: form.ownerEmail,
          phone: form.ownerPhone,
        },
        restaurant: {
          name: form.restaurantName,
          slug: form.slug?.trim() || undefined,
          city: form.city || undefined,
          address: form.address || undefined,
        },
      })
      .then(({ data }) => {
        setResult(data);
        setForm({
          ownerName: '',
          ownerEmail: '',
          ownerPhone: '',
          restaurantName: '',
          slug: '',
          city: '',
          address: '',
        });
      })
      .catch((err) => setError(err.response?.data?.error || 'Create failed'))
      .finally(() => setLoading(false));
  };

  return (
    <div className="mx-auto max-w-lg">
      <h1 className="mb-2 text-2xl font-semibold text-gray-900">Create restaurant</h1>
      <p className="mb-6 text-sm text-gray-500">Add a new restaurant and owner. A password will be generated and sent to the owner&apos;s email.</p>

      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      {result && (
        <div className="mb-4 space-y-2">
          <Alert variant="success">
            {result.message}
            <p className="mt-2 text-sm">
              Restaurant: {result.restaurant?.name} · Owner: {result.restaurant?.owner?.email}
            </p>
            {result.restaurant?.slug && (
              <p className="mt-1 text-sm text-gray-700">
                Ordering link: <strong>https://{result.restaurant.slug}.restrobomb.com</strong> (table QR codes will use this)
              </p>
            )}
            {result.emailSent === false && result.temporaryPassword && (
              <p className="mt-2 text-sm font-medium text-gray-800">
                Temporary password (share with owner): <code className="rounded bg-gray-100 px-1.5 py-0.5">{result.temporaryPassword}</code>
              </p>
            )}
          </Alert>
          {result.emailSent === false && !result.temporaryPassword && (
            <Alert variant="error">
              Credentials could not be sent by email. Please check SMTP configuration or contact the owner to set up access.
            </Alert>
          )}
        </div>
      )}

      <Card>
        <form onSubmit={handleSubmit} className="space-y-4">
          <h2 className="font-medium text-gray-900">Owner</h2>
          <input
            type="text"
            placeholder="Owner name *"
            value={form.ownerName}
            onChange={(e) => setForm((p) => ({ ...p, ownerName: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="email"
            placeholder="Owner email *"
            value={form.ownerEmail}
            onChange={(e) => setForm((p) => ({ ...p, ownerEmail: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="tel"
            placeholder="Owner phone *"
            value={form.ownerPhone}
            onChange={(e) => setForm((p) => ({ ...p, ownerPhone: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <h2 className="pt-2 font-medium text-gray-900">Restaurant</h2>
          <input
            type="text"
            placeholder="Restaurant name *"
            value={form.restaurantName}
            onChange={(e) => setForm((p) => ({ ...p, restaurantName: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <div>
            <input
              type="text"
              placeholder="Subdomain / slug (optional, e.g. joes-pizza)"
              value={form.slug}
              onChange={(e) => setForm((p) => ({ ...p, slug: e.target.value.replace(/\s/g, '-').toLowerCase() }))}
              className="w-full rounded border border-gray-300 px-3 py-2"
            />
            <p className="mt-1 text-xs text-gray-500">Customer ordering link: https://<strong>{form.slug || 'slug'}</strong>.restrobomb.com — leave empty to auto-generate from name</p>
          </div>
          <input
            type="text"
            placeholder="City"
            value={form.city}
            onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <input
            type="text"
            placeholder="Address"
            value={form.address}
            onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
            className="w-full rounded border border-gray-300 px-3 py-2"
          />
          <Button type="submit" disabled={loading}>
            {loading ? 'Creating…' : 'Create restaurant'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
