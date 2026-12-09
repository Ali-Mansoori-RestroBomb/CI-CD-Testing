import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Card from '../../components/ui/Card.jsx';
import { hasPlanFeature } from '../../config/plans.js';

export default function ComboTemplateManager() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [restaurant, setRestaurant] = useState(null);
  const [gateLoading, setGateLoading] = useState(true);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ name: '', price: '', steps: [{ label: '', category: '', maxPicks: 1 }] });
  const [categories, setCategories] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const fetchData = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      const [tRes, cRes] = await Promise.all([
        axios.get('/restaurants/me/combo-templates'),
        axios.get(`/restaurants/${restaurantId}/menu/categories`).catch(() => ({ data: [] })),
      ]);
      setTemplates(tRes.data || []);
      setCategories(Array.isArray(cRes.data) ? cRes.data : []);
    } catch {
      /* ignore */
    } finally {
      setLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    setGateLoading(true);
    axios
      .get('/restaurants/me')
      .then(({ data }) => setRestaurant(data))
      .catch(() => setRestaurant(null))
      .finally(() => setGateLoading(false));
  }, []);

  useEffect(() => {
    if (restaurant && hasPlanFeature(restaurant, 'buildYourCombo')) {
      fetchData();
    } else if (restaurant) {
      setLoading(false);
    }
  }, [restaurant, fetchData]);

  const resetForm = () => {
    setEditingId(null);
    setForm({ name: '', price: '', steps: [{ label: '', category: '', maxPicks: 1 }] });
    setError('');
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.price) { setError('Name and price required'); return; }
    if (form.steps.some((s) => !s.label || !s.category)) { setError('All steps need a label and category'); return; }
    setSaving(true);
    setError('');
    try {
      if (editingId) {
        await axios.patch(`/restaurants/me/combo-templates/${editingId}`, form);
      } else {
        await axios.post('/restaurants/me/combo-templates', form);
      }
      resetForm();
      fetchData();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const startEdit = (t) => {
    setEditingId(t._id);
    setForm({ name: t.name, price: String(t.price), steps: t.steps.map((s) => ({ ...s })) });
  };

  const handleDelete = async (id) => {
    if (!confirm('Deactivate this combo template?')) return;
    await axios.delete(`/restaurants/me/combo-templates/${id}`);
    fetchData();
  };

  const addStep = () => setForm((f) => ({ ...f, steps: [...f.steps, { label: '', category: '', maxPicks: 1 }] }));
  const removeStep = (i) => setForm((f) => ({ ...f, steps: f.steps.filter((_, idx) => idx !== i) }));
  const updateStep = (i, field, value) => setForm((f) => ({
    ...f,
    steps: f.steps.map((s, idx) => idx === i ? { ...s, [field]: value } : s),
  }));

  if (gateLoading) return <div className="p-8 text-gray-500">Loading…</div>;

  if (restaurant && !hasPlanFeature(restaurant, 'buildYourCombo')) {
    return (
      <div className="mx-auto max-w-4xl p-6">
        <PageHeader title="Combo Templates" description="Build-your-combo templates for customers" />
        <Card className="border-l-4 border-l-primary-500">
          <p className="text-gray-700">Upgrade your plan to manage build-your-combo templates.</p>
          <p className="mt-2 text-sm text-gray-500">Contact us for a demo or to upgrade.</p>
        </Card>
      </div>
    );
  }

  if (loading) return <div className="p-8 text-gray-500">Loading...</div>;

  return (
    <div className="mx-auto max-w-4xl p-6">
      <PageHeader title="Combo Templates" description="Build-your-combo templates for customers" />

      <div className="mt-6 rounded-xl border bg-white p-6 shadow-sm">
        <h3 className="mb-4 text-sm font-semibold text-gray-700">{editingId ? 'Edit Template' : 'New Template'}</h3>
        <div className="grid grid-cols-2 gap-4 mb-4">
          <input
            placeholder="Combo name"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            className="rounded-lg border px-3 py-2 text-sm"
          />
          <input
            placeholder="Price (₹)"
            type="number"
            value={form.price}
            onChange={(e) => setForm((f) => ({ ...f, price: e.target.value }))}
            className="rounded-lg border px-3 py-2 text-sm"
          />
        </div>
        <div className="space-y-3">
          {form.steps.map((step, i) => (
            <div key={i} className="flex items-center gap-3 rounded-lg bg-gray-50 p-3">
              <span className="text-sm font-bold text-gray-400">{i + 1}</span>
              <input
                placeholder="Step label (e.g. Pick a burger)"
                value={step.label}
                onChange={(e) => updateStep(i, 'label', e.target.value)}
                className="flex-1 rounded border px-2 py-1.5 text-sm"
              />
              <select
                value={step.category}
                onChange={(e) => updateStep(i, 'category', e.target.value)}
                className="rounded border px-2 py-1.5 text-sm"
              >
                <option value="">Category</option>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input
                type="number"
                min={1}
                max={5}
                value={step.maxPicks}
                onChange={(e) => updateStep(i, 'maxPicks', Number(e.target.value))}
                className="w-16 rounded border px-2 py-1.5 text-sm"
                title="Max picks"
              />
              {form.steps.length > 1 && (
                <button onClick={() => removeStep(i)} className="text-red-500 text-sm font-medium">Remove</button>
              )}
            </div>
          ))}
        </div>
        <button onClick={addStep} className="mt-3 text-sm font-medium text-primary-600 hover:underline">+ Add step</button>
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <div className="mt-4 flex gap-3">
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg bg-primary-600 px-5 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50"
          >
            {saving ? 'Saving...' : editingId ? 'Update' : 'Create'}
          </button>
          {editingId && (
            <button onClick={resetForm} className="text-sm text-gray-500 hover:underline">Cancel</button>
          )}
        </div>
      </div>

      <div className="mt-8 space-y-3">
        {templates.map((t) => (
          <div key={t._id} className={`rounded-xl border bg-white p-4 shadow-sm ${!t.isActive ? 'opacity-50' : ''}`}>
            <div className="flex items-center justify-between">
              <div>
                <h4 className="font-semibold text-gray-800">{t.name}</h4>
                <p className="text-sm text-gray-500">
                  ₹{t.price} · {t.steps.length} step{t.steps.length !== 1 ? 's' : ''} · Save ₹{t.savings || 0}
                </p>
                <p className="mt-1 text-xs text-gray-400">
                  {t.steps.map((s) => s.label).join(' → ')}
                </p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => startEdit(t)} className="text-sm font-medium text-primary-600 hover:underline">Edit</button>
                <button onClick={() => handleDelete(t._id)} className="text-sm font-medium text-red-500 hover:underline">Delete</button>
              </div>
            </div>
          </div>
        ))}
        {templates.length === 0 && <p className="text-center text-sm text-gray-400">No combo templates yet</p>}
      </div>
    </div>
  );
}
