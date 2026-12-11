import { useState, useRef, useEffect } from 'react';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';

const DEFAULT_CATEGORIES = ['Starters', 'Main Course', 'Biryani', 'Breads', 'Desserts', 'Beverages'];

export default function MenuQuickAdd({ onDone, onBack }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const nameRef = useRef(null);

  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ name: '', price: '', category: '', isVeg: true });
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    nameRef.current?.focus();
  }, [items.length]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.price) {
      setError('Name and price are required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const category = form.category || 'Uncategorized';
      await axios.post(`/restaurants/${restaurantId}/menu/items`, {
        name: form.name.trim(),
        price: parseFloat(form.price),
        category,
        isVeg: form.isVeg,
      });

      setItems((prev) => [
        { name: form.name.trim(), price: form.price, category, isVeg: form.isVeg },
        ...prev,
      ]);

      if (category && !categories.includes(category)) {
        setCategories((prev) => [...prev, category]);
      }

      setForm({ name: '', price: '', category: form.category, isVeg: form.isVeg });
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to add item');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-md">
        <button type="button" onClick={onBack} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
          ← Back
        </button>
        <h2 className="text-xl font-bold text-gray-900">Add items ({items.length} added)</h2>
        <p className="mt-1 text-sm text-gray-500">Add items quickly — you can enhance them later</p>

        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        )}

        <form onSubmit={handleAdd} className="mt-5 space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
          <input
            ref={nameRef}
            type="text"
            placeholder="Item name"
            value={form.name}
            onChange={(e) => {
              setForm((p) => ({ ...p, name: e.target.value }));
              setError('');
            }}
            className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
          />
          <div className="flex gap-3">
            <input
              type="number"
              placeholder="₹ Price"
              value={form.price}
              onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
              className="w-28 rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              min="0"
              step="1"
            />
            <select
              value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              className="flex-1 rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            >
              <option value="">Category</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                checked={form.isVeg}
                onChange={() => setForm((p) => ({ ...p, isVeg: true }))}
                className="accent-green-600"
              />
              <span className="inline-block h-3 w-3 rounded-sm bg-green-600" />
              Veg
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                checked={!form.isVeg}
                onChange={() => setForm((p) => ({ ...p, isVeg: false }))}
                className="accent-red-500"
              />
              <span className="inline-block h-3 w-3 rounded-sm bg-red-500" />
              Non-veg
            </label>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
          >
            {saving ? 'Adding...' : '+ Add item'}
          </button>
        </form>

        {items.length > 0 && (
          <>
            <div className="mt-5 space-y-2">
              <p className="text-sm font-medium text-gray-500">Recently added</p>
              {items.slice(0, 10).map((item, i) => (
                <div
                  key={`${item.name}-${i}`}
                  className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2"
                >
                  <div className="flex items-center gap-2 text-sm">
                    <span className={`inline-block h-2.5 w-2.5 rounded-sm ${item.isVeg ? 'bg-green-600' : 'bg-red-500'}`} />
                    <span className="font-medium text-gray-900">{item.name}</span>
                    {item.category && <span className="text-gray-400">· {item.category}</span>}
                  </div>
                  <span className="text-sm font-medium text-gray-900">₹{item.price}</span>
                </div>
              ))}
              {items.length > 10 && (
                <p className="text-center text-xs text-gray-400">+{items.length - 10} more</p>
              )}
            </div>
            <button
              type="button"
              onClick={onDone}
              className="mt-6 w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700"
            >
              Done — continue to setup →
            </button>
          </>
        )}
      </div>
    </div>
  );
}
