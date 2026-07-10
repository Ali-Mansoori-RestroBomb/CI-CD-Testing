import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Badge from '../../components/ui/Badge.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import { IconRiders } from '../../components/icons/index.jsx';

export default function RidersPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [riders, setRiders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [copySuccess, setCopySuccess] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ name: '', phone: '', password: '' });

  const fetchRiders = () => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/riders`)
      .then(({ data }) => setRiders(data))
      .catch(() => setError('Failed to load riders'))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchRiders();
  }, [restaurantId]);

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!form.name.trim() || !form.phone.trim()) {
      setError('Name and phone required');
      return;
    }
    const payload = { name: form.name.trim(), phone: form.phone.trim() };
    if (form.password.trim()) payload.password = form.password;
    if (editingId) {
      axios
        .patch(`/restaurants/${restaurantId}/riders/${editingId}`, payload)
        .then(() => {
          fetchRiders();
          setForm({ name: '', phone: '', password: '' });
          setEditingId(null);
          setShowForm(false);
        })
        .catch((err) => setError(err.response?.data?.error || 'Update failed'));
    } else {
      axios
        .post(`/restaurants/${restaurantId}/riders`, payload)
        .then(() => {
          fetchRiders();
          setForm({ name: '', phone: '', password: '' });
          setShowForm(false);
        })
        .catch((err) => setError(err.response?.data?.error || 'Create failed'));
    }
  };

  const handleToggleActive = (rider) => {
    axios
      .patch(`/restaurants/${restaurantId}/riders/${rider._id}`, {
        isActive: !rider.isActive,
      })
      .then(() => fetchRiders())
      .catch((err) => setError(err.response?.data?.error || 'Update failed'));
  };

  const handleDelete = (riderId) => {
    if (!window.confirm('Remove this rider?')) return;
    axios
      .delete(`/restaurants/${restaurantId}/riders/${riderId}`)
      .then(() => fetchRiders())
      .catch((err) => setError(err.response?.data?.error || 'Delete failed'));
  };

  const customerPwaOrigin = import.meta.env.VITE_CUSTOMER_PWA_URL || (typeof window !== 'undefined' ? window.location.origin : '');
  const deliveryUrl = restaurantId && customerPwaOrigin ? `${customerPwaOrigin.replace(/\/$/, '')}/r/${restaurantId}/delivery` : '';

  const copyDeliveryLink = () => {
    if (!deliveryUrl) return;
    navigator.clipboard.writeText(deliveryUrl).then(() => { setCopySuccess(true); setTimeout(() => setCopySuccess(false), 2000); }).catch(() => setError('Failed to copy'));
  };

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader
        title="Riders"
        description="Manage delivery riders. Set a Fleet app password so riders can log in and see their assigned orders."
        actions={!showForm && !editingId ? <Button onClick={() => setShowForm(true)}>Add rider</Button> : null}
      />

      {deliveryUrl && (
        <Card className="mb-6">
          <h2 className="mb-2 text-sm font-semibold text-gray-700">Delivery order link</h2>
          <p className="mb-2 text-xs text-gray-500">Share this link so customers at home can order delivery (no table QR needed).</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 truncate rounded bg-gray-100 px-2 py-1.5 text-sm text-gray-800">{deliveryUrl}</code>
            <Button size="sm" variant="secondary" onClick={copyDeliveryLink}>
              {copySuccess ? 'Copied!' : 'Copy link'}
            </Button>
            <a
              href={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(deliveryUrl)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-primary-600 hover:underline"
            >
              Get QR code
            </a>
          </div>
        </Card>
      )}

      {error && (
        <Alert variant="error" className="mb-6">
          {error}
        </Alert>
      )}

      {(showForm || editingId) && (
        <Card className="mb-6">
          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              type="text"
              placeholder="Name"
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            />
            <Input
              type="tel"
              placeholder="Phone"
              value={form.phone}
              onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
            />
            <Input
              type="password"
              placeholder="Fleet app password (optional)"
              value={form.password}
              onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
              autoComplete="new-password"
            />
            <div className="flex gap-2">
              <Button type="submit">{editingId ? 'Update' : 'Add'}</Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setShowForm(false);
                  setEditingId(null);
                  setForm({ name: '', phone: '', password: '' });
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-16 w-full rounded-xl" />
          ))}
        </div>
      ) : riders.length === 0 ? (
        <EmptyState
          icon={<IconRiders />}
          title="No riders yet"
          description="Add a rider to assign to delivery orders."
          action={<Button onClick={() => setShowForm(true)}>Add rider</Button>}
        />
      ) : (
        <div className="space-y-3">
          {riders.map((r) => (
            <Card key={r._id} hover className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-gray-900">{r.name}</span>
                <span className="text-sm text-gray-600">{r.phone}</span>
                <Badge variant={r.isActive ? 'success' : 'neutral'}>
                  {r.isActive ? 'Active' : 'Inactive'}
                </Badge>
                <Badge variant={r.hasPassword ? 'success' : 'warning'}>
                  {r.hasPassword ? 'Login enabled' : 'No password — set one to enable login'}
                </Badge>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => { setEditingId(r._id); setForm({ name: r.name, phone: r.phone, password: '' }); }}>
                  Edit
                </Button>
                <Button size="sm" variant="ghost" onClick={() => handleToggleActive(r)}>
                  {r.isActive ? 'Deactivate' : 'Activate'}
                </Button>
                <Button size="sm" variant="ghost" className="text-danger-600 hover:bg-danger-50" onClick={() => handleDelete(r._id)}>
                  Remove
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
