import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import { getAgentStatus } from '../../api/printAgent.js';

/**
 * Category-wise KOT printer routing (#30).
 *
 * A kitchen with a starters section and a dessert counter wants each to receive
 * only its own lines, instead of one long ticket every chef has to read past.
 *
 * The owner maps CATEGORIES to printers because that is how they already think
 * about the menu. Printer options come from the keys paired agents actually
 * register, so you cannot route a category at a printer that does not exist.
 *
 * Anything left on "Main kitchen" goes to the default ticket — which is also what
 * happens to a category added later, so a new dish can never silently fail to
 * reach the kitchen.
 */
const DEFAULT_KEY = 'kot';

export default function KotCategoryRouting({ restaurant, onSaved }) {
  const [categories, setCategories] = useState(null);
  const [printerKeys, setPrinterKeys] = useState([]);
  const [routing, setRouting] = useState(() => ({ ...(restaurant?.settings?.kot?.categoryPrinters || {}) }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const restaurantId = restaurant?._id || restaurant?.id;

  useEffect(() => {
    let dead = false;
    (async () => {
      try {
        const { data } = await axios.get(`/restaurants/${restaurantId}/menu/categories`);
        if (!dead) setCategories(Array.isArray(data) ? data : []);
      } catch (_) {
        if (!dead) { setCategories([]); setError('Could not load categories'); }
      }
      try {
        const status = await getAgentStatus();
        // Union of every key the paired devices claim to drive.
        const keys = [...new Set((status?.agents || []).flatMap((a) => a.printerKeys || []))]
          .filter((k) => k && k !== DEFAULT_KEY);
        if (!dead) setPrinterKeys(keys);
      } catch (_) { /* no agents paired yet — only the default is offered */ }
    })();
    return () => { dead = true; };
  }, [restaurantId]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await axios.patch('/restaurants/me', { settings: { kot: { categoryPrinters: routing } } });
      onSaved?.();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save routing');
    } finally {
      setSaving(false);
    }
  };

  const setFor = (cat, key) => setRouting((prev) => {
    const next = { ...prev };
    if (!key) delete next[cat];       // back to the main kitchen ticket
    else next[cat] = key;
    return next;
  });

  const routedCount = Object.keys(routing).length;

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600">
        Send each category to its own printer, so a section only gets the lines it
        cooks. Anything left on <span className="font-medium">Main kitchen</span> prints
        on the usual ticket.
      </p>

      {printerKeys.length === 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          No extra printers are paired yet. Pair a second device in Printer settings
          and give it its own printer key — then it will appear here.
        </p>
      )}

      {categories === null && <p className="text-sm text-gray-400">Loading categories…</p>}
      {categories?.length === 0 && <p className="text-sm text-gray-500">No menu categories yet.</p>}

      {categories?.length > 0 && (
        <div className="divide-y divide-gray-100 rounded-lg border border-gray-200">
          {categories.map((cat) => (
            <div key={cat} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="truncate text-sm text-gray-800">{cat}</span>
              <select
                aria-label={`Printer for ${cat}`}
                value={routing[cat] || ''}
                onChange={(e) => setFor(cat, e.target.value)}
                disabled={printerKeys.length === 0}
                className="shrink-0 rounded border border-gray-200 bg-white px-2 py-1 text-xs text-gray-700 disabled:opacity-50"
              >
                <option value="">Main kitchen</option>
                {printerKeys.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
          ))}
        </div>
      )}

      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="min-h-[44px] rounded-lg bg-gray-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40"
        >
          {saving ? 'Saving…' : 'Save routing'}
        </button>
        {routedCount > 0 && (
          <span className="text-xs text-gray-500">
            {routedCount} categor{routedCount === 1 ? 'y' : 'ies'} routed
          </span>
        )}
      </div>
    </div>
  );
}
