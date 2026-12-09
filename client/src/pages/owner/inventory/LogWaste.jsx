/**
 * LogWaste — waste log list + inline log form.
 *
 * Design (ui-ux-pro-max): orange primary #ea580c (primary-* tokens),
 * orange-tint accents, gray neutrals, inline SVG icons, no emoji.
 * Flat/clean operational style; mobile-first responsive layout.
 *
 * Reuses WasteTab logic from InventoryPage.jsx:
 *   GET  /restaurants/:rid/inventory/waste        → { logs: [...] }
 *   GET  /restaurants/:rid/inventory/ingredients  → [...]
 *   POST /restaurants/:rid/inventory/waste        → { ingredientId, quantity, reason, notes }
 *
 * Reasons: spoilage / cooking_error / over_portion / breakage / expired / other
 * Default reason: spoilage
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import axios from '../../../api/axiosInstance.js';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import SearchableSelect from '../../../components/ui/SearchableSelect.jsx';

/* ─── constants ──────────────────────────────────────────────────────────── */

const WASTE_REASONS = [
  { value: 'spoilage',      label: 'Spoilage' },
  { value: 'cooking_error', label: 'Cooking Error' },
  { value: 'over_portion',  label: 'Over Portion' },
  { value: 'breakage',      label: 'Breakage' },
  { value: 'expired',       label: 'Expired' },
  { value: 'other',         label: 'Other' },
];

/** Map reason value → badge color variant */
const REASON_VARIANT = {
  spoilage:      'warning',
  cooking_error: 'danger',
  over_portion:  'info',
  breakage:      'danger',
  expired:       'warning',
  other:         'neutral',
};

const EMPTY_FORM = { ingredientId: '', quantity: '', reason: 'spoilage', notes: '' };

/** Hide native number spinners; keeps type="number" for mobile keyboards. */
const NUM_INPUT_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

/* ─── inline SVG icons ───────────────────────────────────────────────────── */

function IconTrash() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-5 w-5"
      aria-hidden="true"
    >
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

function IconChevronLeft() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
      aria-hidden="true"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

/* ─── helpers ────────────────────────────────────────────────────────────── */

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '—';
  }
}

function reasonLabel(value) {
  return WASTE_REASONS.find((r) => r.value === value)?.label || value;
}

/* ─── form overlay ───────────────────────────────────────────────────────── */

/**
 * BUG-019: an ingredient known to be at 0 (or, per BUG-015, briefly negative
 * before that clamp lands) stock has none left to waste — picking it and
 * submitting a quantity only drives an already-empty ingredient further
 * wrong. Never hides on a GUESS, though: an ingredient whose currentStock
 * isn't a tracked number at all stays in the list.
 */
export function wasteableIngredients(ingredients = []) {
  return ingredients.filter((i) => !(Number.isFinite(i?.currentStock) && i.currentStock <= 0));
}

function WasteFormOverlay({ ingredients, onClose, onSaved, restaurantId }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = (field) => (e) =>
    setForm((p) => ({ ...p, [field]: e.target.value }));

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    axios
      .post(`/restaurants/${restaurantId}/inventory/waste`, form)
      .then(() => {
        setSaving(false);
        onSaved();
      })
      .catch((err) => {
        setSaving(false);
        setError(err.response?.data?.error || 'Failed to log waste');
      });
  };

  return (
    <>
      {/* backdrop */}
      <div
        className="fixed inset-0 z-40 bg-black/30"
        aria-hidden="true"
        onClick={onClose}
      />

      {/* panel */}
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Log waste"
        className="fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-white px-5 py-6 shadow-2xl sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-20 sm:w-full sm:max-w-md sm:-translate-x-1/2 sm:rounded-2xl"
      >
        {/* header */}
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Log waste</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Record spoilage or other inventory loss. Stock is reduced after save.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/40 transition-colors duration-150"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        {error && (
          <Alert variant="error" className="mb-4">
            {error}
          </Alert>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {/* ingredient */}
          <div>
            <label
              htmlFor="waste-ingredient"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Ingredient <span className="text-red-500">*</span>
            </label>
            <SearchableSelect
              id="waste-ingredient"
              aria-label="Ingredient"
              value={form.ingredientId}
              onChange={set('ingredientId')}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
            >
              <option value="">Select ingredient...</option>
              {wasteableIngredients(ingredients).map((i) => (
                <option key={i._id} value={i._id}>
                  {i.name} ({i.unit})
                </option>
              ))}
            </SearchableSelect>
          </div>

          {/* quantity */}
          <div>
            <label
              htmlFor="waste-quantity"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Quantity <span className="text-red-500">*</span>
            </label>
            <input
              id="waste-quantity"
              aria-label="Quantity"
              type="number"
              min={0}
              step="any"
              required
              value={form.quantity}
              onChange={set('quantity')}
              placeholder="0"
              className={`w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20 ${NUM_INPUT_CLASS}`}
            />
          </div>

          {/* reason */}
          <div>
            <label
              htmlFor="waste-reason"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Reason
            </label>
            <select
              id="waste-reason"
              aria-label="Reason"
              value={form.reason}
              onChange={set('reason')}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
            >
              {WASTE_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          {/* notes */}
          <div>
            <label
              htmlFor="waste-notes"
              className="mb-1 block text-sm font-medium text-gray-700"
            >
              Notes
            </label>
            <input
              id="waste-notes"
              aria-label="Notes"
              type="text"
              value={form.notes}
              onChange={set('notes')}
              placeholder="Optional details"
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20"
            />
          </div>

          {/* actions */}
          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <Button variant="secondary" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}

/* ─── main component ─────────────────────────────────────────────────────── */

export default function LogWaste() {
  const navigate = useNavigate();
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;

  const [logs, setLogs] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');

  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/inventory/waste`),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
    ])
      .then(([w, i]) => {
        setLogs(w.data.logs || []);
        setIngredients(i.data || []);
      })
      .catch(() => setError('Failed to load waste logs'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  const handleSaved = () => {
    setShowForm(false);
    fetchAll();
  };

  /* ── skeleton ── */
  if (loading) {
    return (
      <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 h-8 w-48 animate-pulse rounded-lg bg-gray-200" />
        <div className="space-y-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-16 animate-pulse rounded-xl bg-gray-100" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      {/* ── back + header ── */}
      <button
        type="button"
        onClick={() => navigate('/inventory')}
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-800 transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-primary-500/40 rounded"
        aria-label="Back to inventory"
      >
        <IconChevronLeft />
        Back to Inventory
      </button>

      <PageHeader
        title="Waste Log"
        description="Track spoilage, cooking errors, and other inventory loss."
        actions={
          <Button
            onClick={() => setShowForm(true)}
            className="inline-flex items-center gap-2"
          >
            <IconPlus />
            Log Waste
          </Button>
        }
      />

      {/* ── global error ── */}
      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      {/* ── waste list ── */}
      <div className="space-y-3">
        {logs.length === 0 ? (
          <Card className="flex flex-col items-center py-12 text-center">
            <span className="mb-3 inline-flex rounded-full bg-orange-50 p-4 text-primary-600">
              <IconTrash />
            </span>
            <p className="text-sm font-medium text-gray-700">No waste logged yet</p>
            <p className="mt-1 text-xs text-gray-400">
              Log spoilage and errors to track inventory loss over time.
            </p>
            <Button
              className="mt-5 inline-flex items-center gap-2"
              onClick={() => setShowForm(true)}
            >
              <IconPlus />
              Log first waste entry
            </Button>
          </Card>
        ) : (
          logs.map((log) => {
            const ingName =
              log.ingredientId?.name || log.ingredientName || '—';
            const unit = log.unit || log.ingredientId?.unit || '';
            const label = reasonLabel(log.reason);
            const badgeVariant =
              REASON_VARIANT[log.reason] || 'neutral';

            return (
              <Card key={log._id} padding="none">
                <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:gap-4">
                  {/* ── orange reason icon dot ── */}
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-50 text-primary-600">
                    <IconTrash />
                  </div>

                  {/* ── main content ── */}
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-gray-900 text-sm leading-snug">
                        {ingName}
                      </span>
                      <Badge variant={badgeVariant}>{label}</Badge>
                    </div>

                    <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-gray-500">
                      <span>
                        <span className="font-medium text-gray-700">
                          {log.quantity}
                        </span>{' '}
                        {unit}
                      </span>
                      {log.loggedByName && (
                        <span>by {log.loggedByName}</span>
                      )}
                      <span>{formatDate(log.createdAt)}</span>
                    </div>

                    {log.notes ? (
                      <p className="mt-1.5 text-xs text-gray-400 italic line-clamp-1">
                        {log.notes}
                      </p>
                    ) : null}
                  </div>

                  {/* ── loggedBy (larger screens show explicitly) ── */}
                  <div className="hidden sm:block shrink-0 text-right text-xs text-gray-500">
                    {log.loggedByName || '—'}
                  </div>
                </div>
              </Card>
            );
          })
        )}
      </div>

      {/* ── log waste form overlay ── */}
      {showForm && (
        <WasteFormOverlay
          ingredients={ingredients}
          restaurantId={restaurantId}
          onClose={() => setShowForm(false)}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
