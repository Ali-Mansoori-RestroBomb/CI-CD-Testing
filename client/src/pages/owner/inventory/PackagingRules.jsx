/**
 * PackagingRules — Packaging rules editor.
 *
 * Design (ui-ux-pro-max): orange primary #ea580c (primary-* tokens),
 * orange-tint accents, gray neutrals, inline SVG icons, no emoji.
 * Flat/clean operational style; mobile-first responsive layout.
 *
 * API (Task-2 endpoints):
 *   GET    /restaurants/:rid/inventory/packaging-rules
 *   POST   /restaurants/:rid/inventory/packaging-rules
 *   PATCH  /restaurants/:rid/inventory/packaging-rules/:id
 *   DELETE /restaurants/:rid/inventory/packaging-rules/:id
 *
 * PackagingRule shape:
 *   { _id, name, scope:'order_type'|'dish'|'bill', match?, items:[{ingredientId,quantity}], active }
 *
 * Scopes:
 *   bill       → "Every order"     — no match control
 *   order_type → "By order type"   — match select: dine_in | delivery | counter
 *   dish       → "By dish"         — match text/id input
 */

import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import axios from '../../../api/axiosInstance.js';
import {
  listPackagingRules,
  createPackagingRule,
  updatePackagingRule,
  deletePackagingRule,
} from '../../../api/inventory.js';
import Button from '../../../components/ui/Button.jsx';
import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import SearchableSelect from '../../../components/ui/SearchableSelect.jsx';

/* ─── constants ──────────────────────────────────────────────────────────── */

const SCOPE_OPTIONS = [
  { value: 'bill',       label: 'Every order' },
  { value: 'order_type', label: 'By order type' },
  { value: 'dish',       label: 'By dish' },
];

const ORDER_TYPE_OPTIONS = [
  { value: 'dine_in',  label: 'Dine-in' },
  { value: 'delivery', label: 'Delivery' },
  { value: 'counter',  label: 'Counter' },
];

const SCOPE_LABEL = Object.fromEntries(SCOPE_OPTIONS.map((s) => [s.value, s.label]));

const EMPTY_ITEM = { ingredientId: '', quantity: '' };

const EMPTY_FORM = {
  name: '',
  scope: 'bill',
  match: '',
  items: [{ ...EMPTY_ITEM }],
  active: true,
};

/** Hide native number spinners while keeping type="number" for mobile keyboards. */
const NUM_CLASS =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

const SELECT_CLASS =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20';

const INPUT_CLASS =
  'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 shadow-sm transition focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20';

/* ─── inline SVG icons ───────────────────────────────────────────────────── */

function IconChevronLeft() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className="h-4 w-4" aria-hidden="true">
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

function IconPlus() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
      className="h-4 w-4" aria-hidden="true">
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="h-4 w-4" aria-hidden="true">
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

function IconPackage() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"
      className="h-6 w-6" aria-hidden="true">
      <path d="M16.5 9.4l-9-5.19M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
      <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
      <line x1="12" y1="22.08" x2="12" y2="12" />
    </svg>
  );
}

/* ─── helpers ────────────────────────────────────────────────────────────── */

function ingredientSummary(items) {
  if (!items || items.length === 0) return '—';
  return items
    .map((it) => {
      const name =
        typeof it.ingredientId === 'object'
          ? it.ingredientId?.name
          : it.ingredientId;
      return `${name} ×${it.quantity}`;
    })
    .join(', ');
}

/* ─── Add Rule form overlay ──────────────────────────────────────────────── */

function AddRuleOverlay({ ingredients, restaurantId, onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = (field) => (e) =>
    setForm((p) => ({ ...p, [field]: e.target.value }));

  /* item row helpers */
  const setItem = (idx, field) => (e) =>
    setForm((p) => {
      const items = [...p.items];
      items[idx] = { ...items[idx], [field]: e.target.value };
      return { ...p, items };
    });

  const addItemRow = () =>
    setForm((p) => ({ ...p, items: [...p.items, { ...EMPTY_ITEM }] }));

  const removeItemRow = (idx) =>
    setForm((p) => ({
      ...p,
      items: p.items.filter((_, i) => i !== idx),
    }));

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');

    const items = form.items
      .filter((it) => it.ingredientId && it.quantity)
      .map((it) => ({ ingredientId: it.ingredientId, quantity: Number(it.quantity) }));

    if (items.length === 0) {
      setError('Add at least one ingredient item.');
      return;
    }

    const body = {
      name: form.name,
      scope: form.scope,
      items,
      active: form.active,
    };
    if (form.scope !== 'bill') {
      body.match = form.match;
    }

    setSaving(true);
    createPackagingRule(restaurantId, body)
      .then(() => {
        setSaving(false);
        onSaved();
      })
      .catch((err) => {
        setSaving(false);
        setError(err.response?.data?.error || 'Failed to save rule');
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
        aria-label="Add packaging rule"
        className="fixed inset-x-0 bottom-0 z-50 max-h-[90vh] overflow-y-auto rounded-t-2xl bg-white px-5 py-6 shadow-2xl sm:inset-x-auto sm:bottom-auto sm:left-1/2 sm:top-16 sm:w-full sm:max-w-lg sm:-translate-x-1/2 sm:rounded-2xl"
      >
        {/* header */}
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Add packaging rule</h2>
            <p className="mt-0.5 text-xs text-gray-500">
              Define when packaging materials are consumed per order.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 focus:outline-none focus:ring-2 focus:ring-primary-500/40 transition-colors duration-150"
          >
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              className="h-4 w-4" aria-hidden="true">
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
          {/* name */}
          <div>
            <label htmlFor="pkg-name" className="mb-1 block text-sm font-medium text-gray-700">
              Rule name <span className="text-red-500">*</span>
            </label>
            <input
              id="pkg-name"
              aria-label="Rule name"
              type="text"
              required
              value={form.name}
              onChange={set('name')}
              placeholder="e.g. Delivery bag"
              className={INPUT_CLASS}
            />
          </div>

          {/* scope */}
          <div>
            <label htmlFor="pkg-scope" className="mb-1 block text-sm font-medium text-gray-700">
              Scope <span className="text-red-500">*</span>
            </label>
            <select
              id="pkg-scope"
              aria-label="Scope"
              value={form.scope}
              onChange={set('scope')}
              className={SELECT_CLASS}
            >
              {SCOPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>

          {/* match: order_type */}
          {form.scope === 'order_type' && (
            <div>
              <label htmlFor="pkg-order-type" className="mb-1 block text-sm font-medium text-gray-700">
                Order type <span className="text-red-500">*</span>
              </label>
              <select
                id="pkg-order-type"
                aria-label="Order type"
                value={form.match}
                onChange={set('match')}
                required
                className={SELECT_CLASS}
              >
                <option value="">Select order type...</option>
                {ORDER_TYPE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
          )}

          {/* match: dish */}
          {form.scope === 'dish' && (
            <div>
              <label htmlFor="pkg-dish" className="mb-1 block text-sm font-medium text-gray-700">
                Dish ID or name <span className="text-red-500">*</span>
              </label>
              <input
                id="pkg-dish"
                aria-label="Dish ID or name"
                type="text"
                required
                value={form.match}
                onChange={set('match')}
                placeholder="Menu item ID"
                className={INPUT_CLASS}
              />
            </div>
          )}

          {/* item rows */}
          <div>
            <p className="mb-2 text-sm font-medium text-gray-700">
              Packaging items <span className="text-red-500">*</span>
            </p>
            <div className="space-y-2">
              {form.items.map((item, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  {/* ingredient select */}
                  <div className="flex-1">
                    <label
                      htmlFor={`pkg-ingredient-${idx}`}
                      className="sr-only"
                    >
                      Ingredient
                    </label>
                    <SearchableSelect
                      id={`pkg-ingredient-${idx}`}
                      aria-label="Ingredient"
                      value={item.ingredientId}
                      onChange={setItem(idx, 'ingredientId')}
                      className={SELECT_CLASS}
                    >
                      <option value="">Select ingredient...</option>
                      {ingredients.map((ing) => (
                        <option key={ing._id} value={ing._id}>
                          {ing.name} ({ing.unit})
                          {ing.isPackaging ? ' — packaging' : ''}
                        </option>
                      ))}
                    </SearchableSelect>
                  </div>

                  {/* quantity */}
                  <div className="w-24 shrink-0">
                    <label
                      htmlFor={`pkg-qty-${idx}`}
                      className="sr-only"
                    >
                      Quantity
                    </label>
                    <input
                      id={`pkg-qty-${idx}`}
                      aria-label="Quantity"
                      type="number"
                      min={0}
                      step="any"
                      value={item.quantity}
                      onChange={setItem(idx, 'quantity')}
                      placeholder="Qty"
                      className={`${INPUT_CLASS} ${NUM_CLASS}`}
                    />
                  </div>

                  {/* remove row */}
                  {form.items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeItemRow(idx)}
                      aria-label="Remove item"
                      className="shrink-0 rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500 focus:outline-none focus:ring-2 focus:ring-red-300 transition-colors duration-150"
                    >
                      <IconTrash />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {/* add item row */}
            <button
              type="button"
              onClick={addItemRow}
              className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-primary-600 hover:text-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 rounded transition-colors duration-150"
            >
              <IconPlus />
              Add ingredient row
            </button>
          </div>

          {/* actions */}
          <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
            <Button variant="secondary" type="button" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving}>
              Save rule
            </Button>
          </div>
        </form>
      </div>
    </>
  );
}

/* ─── main component ─────────────────────────────────────────────────────── */

export default function PackagingRules() {
  const navigate = useNavigate();
  const restaurant = useRestaurant();
  const restaurantId = restaurant?._id;

  const [rules, setRules] = useState([]);
  const [ingredients, setIngredients] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState('');

  /* ── fetch ── */
  const fetchAll = useCallback(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      listPackagingRules(restaurantId),
      axios.get(`/restaurants/${restaurantId}/inventory/ingredients`),
    ])
      .then(([rulesRes, ingsRes]) => {
        setRules(Array.isArray(rulesRes.data) ? rulesRes.data : []);
        setIngredients(Array.isArray(ingsRes.data) ? ingsRes.data : []);
      })
      .catch(() => setError('Failed to load packaging rules'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  /* ── toggle active ── */
  const handleToggleActive = (rule) => {
    updatePackagingRule(restaurantId, rule._id, { active: !rule.active })
      .then(() => {
        setRules((prev) =>
          prev.map((r) => (r._id === rule._id ? { ...r, active: !r.active } : r))
        );
      })
      .catch(() => setError('Failed to update rule'));
  };

  /* ── delete ── */
  const handleDelete = (rule) => {
    deletePackagingRule(restaurantId, rule._id)
      .then(() => {
        setRules((prev) => prev.filter((r) => r._id !== rule._id));
      })
      .catch(() => setError('Failed to delete rule'));
  };

  /* ── skeleton ── */
  if (loading) {
    return (
      <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
        <div className="mb-6 h-8 w-56 animate-pulse rounded-lg bg-gray-200" />
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-16 animate-pulse rounded-xl bg-gray-100" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      {/* ── back button ── */}
      <button
        type="button"
        onClick={() => navigate('/inventory')}
        className="mb-4 inline-flex items-center gap-1.5 text-sm font-medium text-gray-500 hover:text-gray-800 transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-primary-500/40 rounded"
        aria-label="Back to inventory"
      >
        <IconChevronLeft />
        Back to Inventory
      </button>

      {/* ── page header ── */}
      <PageHeader
        title="Packaging"
        description="Define which materials are consumed per order type or dish."
        actions={
          <Button
            onClick={() => setShowForm(true)}
            className="inline-flex items-center gap-2"
          >
            <IconPlus />
            Add rule
          </Button>
        }
      />

      {/* ── global error ── */}
      {error && (
        <Alert variant="error" className="mb-4">
          {error}
        </Alert>
      )}

      {/* ── rules list ── */}
      <div className="space-y-3">
        {rules.length === 0 ? (
          <Card className="flex flex-col items-center py-12 text-center">
            <span className="mb-3 inline-flex rounded-full bg-orange-50 p-4 text-primary-600">
              <IconPackage />
            </span>
            <p className="text-sm font-medium text-gray-700">No packaging rules yet</p>
            <p className="mt-1 text-xs text-gray-400">
              Add a rule to track packaging material consumption per order.
            </p>
            <Button
              className="mt-5 inline-flex items-center gap-2"
              onClick={() => setShowForm(true)}
            >
              <IconPlus />
              Add first rule
            </Button>
          </Card>
        ) : (
          rules.map((rule) => (
            <Card key={rule._id} padding="none">
              <div className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:gap-4">
                {/* ── icon dot ── */}
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-50 text-primary-600">
                  <IconPackage />
                </div>

                {/* ── main content ── */}
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-gray-900 text-sm leading-snug">
                      {rule.name}
                    </span>
                    <Badge variant={rule.active ? 'success' : 'neutral'}>
                      {rule.active ? 'Active' : 'Inactive'}
                    </Badge>
                  </div>

                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-gray-500">
                    <span>
                      <span className="font-medium text-gray-700">
                        {SCOPE_LABEL[rule.scope] || rule.scope}
                      </span>
                      {rule.match ? ` — ${rule.match}` : ''}
                    </span>
                  </div>

                  <p className="mt-1 text-xs text-gray-400 truncate">
                    {ingredientSummary(rule.items)}
                  </p>
                </div>

                {/* ── actions ── */}
                <div className="flex shrink-0 items-center gap-3">
                  {/* active toggle */}
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={rule.active}
                      onChange={() => handleToggleActive(rule)}
                      aria-label="Toggle active"
                      className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500/20"
                    />
                    <span className="sr-only">Active</span>
                  </label>

                  {/* delete */}
                  <button
                    type="button"
                    onClick={() => handleDelete(rule)}
                    aria-label="Delete"
                    className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500 focus:outline-none focus:ring-2 focus:ring-red-300 transition-colors duration-150"
                  >
                    <IconTrash />
                  </button>
                </div>
              </div>
            </Card>
          ))
        )}
      </div>

      {/* ── add rule overlay ── */}
      {showForm && (
        <AddRuleOverlay
          ingredients={ingredients}
          restaurantId={restaurantId}
          onClose={() => setShowForm(false)}
          onSaved={() => {
            setShowForm(false);
            fetchAll();
          }}
        />
      )}
    </div>
  );
}
