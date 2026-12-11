import { useState, useEffect } from 'react';
import axios from '../../api/axiosInstance.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Input from '../../components/ui/Input.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';

function generateSlotId() {
  return `slot_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function ServiceSlotsPage() {
  const restaurant = useRestaurant();
  const [slots, setSlots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ name: '', startTime: '07:00', endTime: '23:00' });

  useEffect(() => {
    const raw = restaurant?.settings?.serviceSlots;
    setSlots(Array.isArray(raw) ? [...raw] : []);
    setLoading(false);
  }, [restaurant]);

  const openAdd = () => {
    setForm({ name: '', startTime: '07:00', endTime: '23:00' });
    setEditingId(null);
  };

  const openEdit = (slot) => {
    setForm({
      name: slot.name || '',
      startTime: slot.startTime || '07:00',
      endTime: slot.endTime || '23:00',
    });
    setEditingId(slot.id);
  };

  const handleSaveSlot = () => {
    const name = (form.name || '').trim();
    if (!name) {
      setError('Name is required');
      return;
    }
    const startTime = form.startTime || '00:00';
    const endTime = form.endTime || '23:59';
    if (!/^\d{1,2}:\d{2}$/.test(startTime) || !/^\d{1,2}:\d{2}$/.test(endTime)) {
      setError('Times must be in HH:mm format');
      return;
    }
    setError('');
    setSaving(true);
    let nextSlots;
    if (editingId) {
      nextSlots = slots.map((s) =>
        s.id === editingId ? { ...s, name, startTime, endTime } : s
      );
    } else {
      nextSlots = [...slots, { id: generateSlotId(), name, startTime, endTime }];
    }
    const settings = { ...(restaurant?.settings || {}), serviceSlots: nextSlots };
    axios
      .patch('/restaurants/me', { settings })
      .then(() => {
        setSlots(nextSlots);
        setEditingId(null);
        setForm({ name: '', startTime: '07:00', endTime: '23:00' });
      })
      .catch(() => setError('Failed to save'))
      .finally(() => setSaving(false));
  };

  const handleDelete = (id) => {
    if (!window.confirm('Remove this service slot? Menu items assigned to it will become available in all slots.')) return;
    const nextSlots = slots.filter((s) => s.id !== id);
    setSaving(true);
    const settings = { ...(restaurant?.settings || {}), serviceSlots: nextSlots };
    axios
      .patch('/restaurants/me', { settings })
      .then(() => setSlots(nextSlots))
      .catch(() => setError('Failed to delete'))
      .finally(() => setSaving(false));
  };

  if (loading) {
    return (
      <div className="p-6">
        <PageHeader title="Service slots" />
        <p className="text-gray-500">Loading…</p>
      </div>
    );
  }

  return (
    <div className="p-6">
      <PageHeader
        title="Service slots"
        subtitle="Define time slots (e.g. Breakfast, Lunch, Dinner). In Menu, assign items to slots so they appear only when that slot is active."
      />
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-800">
          {error}
        </div>
      )}

      <Card className="mb-6">
        <h2 className="mb-4 text-lg font-semibold text-gray-900">
          {editingId ? 'Edit slot' : 'Add slot'}
        </h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <Input
            label="Name"
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            placeholder="e.g. Breakfast, Lunch, Dinner"
          />
          <Input
            label="Start time"
            type="time"
            value={form.startTime}
            onChange={(e) => setForm((p) => ({ ...p, startTime: e.target.value }))}
          />
          <Input
            label="End time"
            type="time"
            value={form.endTime}
            onChange={(e) => setForm((p) => ({ ...p, endTime: e.target.value }))}
          />
        </div>
        <div className="mt-4 flex gap-2">
          <Button onClick={handleSaveSlot} disabled={saving}>
            {editingId ? 'Update' : 'Add'} slot
          </Button>
          {editingId && (
            <Button variant="secondary" onClick={() => { setEditingId(null); setForm({ name: '', startTime: '07:00', endTime: '23:00' }); }}>
              Cancel
            </Button>
          )}
        </div>
      </Card>

      {slots.length === 0 ? (
        <EmptyState
          title="No service slots"
          message="Add slots like Breakfast (7–10), Lunch (12–3), Dinner (7–11). Then in Menu, set each item to the slots when it’s available."
        />
      ) : (
        <Card>
          <h2 className="mb-4 text-lg font-semibold text-gray-900">Slots</h2>
          <ul className="divide-y divide-gray-200">
            {slots.map((slot) => (
              <li key={slot.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                <div>
                  <span className="font-medium text-gray-900">{slot.name}</span>
                  <span className="ml-2 text-sm text-gray-500">
                    {slot.startTime} – {slot.endTime}
                  </span>
                </div>
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" onClick={() => openEdit(slot)}>
                    Edit
                  </Button>
                  <Button variant="danger" size="sm" onClick={() => handleDelete(slot.id)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
