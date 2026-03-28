import { useState, useEffect } from 'react';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { rowsToCsvString } from './columnMapper.js';

export default function MenuTemplate({ onDone, onBack }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [items, setItems] = useState([]);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    axios
      .get('/restaurants/me/menu-templates')
      .then(({ data }) => setTemplates(data))
      .catch(() => setError('Failed to load templates'))
      .finally(() => setLoading(false));
  }, []);

  const handleSelectTemplate = async (templateId) => {
    setLoading(true);
    try {
      const { data } = await axios.get(`/restaurants/me/menu-templates/${templateId}`);
      setSelectedTemplate(data);
      const flatItems = data.categories.flatMap((cat) =>
        cat.items.map((item) => ({
          name: item.name,
          price: item.suggestedPrice,
          category: cat.name,
          isVeg: item.isVeg,
          courseOrder: cat.courseOrder,
          enabled: true,
        }))
      );
      setItems(flatItems);
    } catch {
      setError('Failed to load template');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleItem = (idx) => {
    setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, enabled: !item.enabled } : item)));
  };

  const handlePriceChange = (idx, value) => {
    setItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, price: parseFloat(value) || 0 } : item))
    );
  };

  const handleImport = async () => {
    const enabledItems = items.filter((i) => i.enabled);
    if (enabledItems.length === 0) {
      setError('Select at least one item');
      return;
    }
    setImporting(true);
    setError('');
    try {
      const csv = rowsToCsvString(enabledItems);
      await axios.post(`/restaurants/${restaurantId}/menu/onboarding-import-csv`, {
        csv,
        mode: 'merge',
      });
      onDone();
    } catch (err) {
      setError(err.response?.data?.error || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  if (!selectedTemplate) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-md">
          <button type="button" onClick={onBack} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
            ← Back
          </button>
          <h2 className="text-xl font-bold text-gray-900">Pick a template close to your menu</h2>
          {error && (
            <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
          )}
          {loading ? (
            <div className="mt-6 flex justify-center">
              <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" />
            </div>
          ) : (
            <div className="mt-5 space-y-3">
              {templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTemplate(t.id)}
                  className="flex w-full items-start gap-4 rounded-2xl border border-gray-200 bg-white p-4 text-left transition hover:border-gray-300 hover:shadow-sm active:scale-[0.99]"
                >
                  <span className="mt-0.5 text-2xl">{t.emoji}</span>
                  <div>
                    <p className="text-sm font-semibold text-gray-900">{t.name}</p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {t.itemCount} items · {t.categoryCount} categories
                    </p>
                    <p className="mt-1 text-xs text-gray-400">{(t.preview || []).join(', ')}...</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  const enabledCount = items.filter((i) => i.enabled).length;
  const categories = [...new Set(items.map((i) => i.category))];

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <button
          type="button"
          onClick={() => {
            setSelectedTemplate(null);
            setItems([]);
          }}
          className="mb-4 text-sm text-gray-500 hover:text-gray-700"
        >
          ← Pick a different template
        </button>
        <h2 className="text-xl font-bold text-gray-900">{selectedTemplate.name}</h2>
        <p className="mt-1 text-sm text-gray-500">
          {items.length} items — adjust prices and remove what you don&apos;t serve
        </p>
        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
        )}

        <div className="mt-5 space-y-6">
          {categories.map((cat) => {
            const catEntries = items
              .map((item, idx) => ({ item, idx }))
              .filter(({ item }) => item.category === cat);
            return (
              <div key={cat}>
                <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">
                  {cat} ({catEntries.filter(({ item }) => item.enabled).length})
                </h3>
                <div className="space-y-1">
                  {catEntries.map(({ item, idx }) => (
                    <div
                      key={idx}
                      className={`flex items-center gap-3 rounded-lg border px-3 py-2 transition ${
                        item.enabled ? 'border-gray-200 bg-white' : 'border-gray-100 bg-gray-50 opacity-50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleItem(idx)}
                        className="shrink-0 text-sm"
                        aria-label={item.enabled ? 'Remove' : 'Add back'}
                      >
                        {item.enabled ? '✓' : '✕'}
                      </button>
                      <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-sm ${item.isVeg ? 'bg-green-600' : 'bg-red-500'}`} />
                      <span
                        className={`flex-1 text-sm ${item.enabled ? 'text-gray-900' : 'text-gray-400 line-through'}`}
                      >
                        {item.name}
                      </span>
                      <div className="flex items-center gap-1">
                        <span className="text-sm text-gray-400">₹</span>
                        <input
                          type="number"
                          value={item.price}
                          onChange={(e) => handlePriceChange(idx, e.target.value)}
                          disabled={!item.enabled}
                          className="w-16 rounded border border-gray-200 px-2 py-1 text-right text-sm focus:border-primary-500 focus:outline-none disabled:bg-gray-50"
                          min="0"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="sticky bottom-0 mt-6 border-t border-gray-200 bg-gray-50 py-4">
          <button
            type="button"
            onClick={handleImport}
            disabled={importing || enabledCount === 0}
            className="w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
          >
            {importing ? 'Importing...' : `Use this menu (${enabledCount} items) →`}
          </button>
        </div>
      </div>
    </div>
  );
}
