/**
 * "What needs you today" — the Advisor card. Ranked, actionable nudges surfaced by
 * Sling's advisor endpoint (stock, offers, complaints, etc). Each item can carry a
 * one-tap `action` that reuses the Phase-2 confirm write path
 * (`POST /brain/ask/confirm`). Renders nothing for low-signal restaurants.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAdvisor, confirmAdvisorAction } from '../../api/brain.js';
import { quickPurchaseStock } from '../../api/inventory.js';

// A stock-reorder nudge → collect qty + price and do a real quick-purchase (StockLog
// type=purchase + costPerUnit), instead of the fire-and-forget brain confirm tool.
const isStockAction = (action) => action?.tool === 'tool_add_ingredient_stock';

/** Inline "how much + what price" form shown when a stock nudge's action is tapped. */
function RestockForm({ item, pending, onSubmit, onCancel }) {
  const p = item.action?.params || {};
  const unit = p.unit || '';
  const [qty, setQty] = useState(p.quantity != null ? String(p.quantity) : '');
  const [price, setPrice] = useState('');
  const qNum = Number(qty);
  const valid = Number.isFinite(qNum) && qNum > 0;
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2 rounded-lg bg-primary-50/70 p-2">
      <label className="text-[11px] text-gray-500">
        Quantity{unit ? ` (${unit})` : ''}
        <input
          type="number" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)}
          className="mt-0.5 block w-24 rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-primary-300"
          aria-label="Quantity to add"
        />
      </label>
      <label className="text-[11px] text-gray-500">
        Total paid (₹, optional)
        <input
          type="number" min="0" step="any" value={price} onChange={(e) => setPrice(e.target.value)}
          className="mt-0.5 block w-28 rounded-md border border-gray-200 px-2 py-1 text-sm text-gray-800 focus:outline-none focus:ring-2 focus:ring-primary-300"
          aria-label="Total price paid"
          placeholder="e.g. 500"
        />
      </label>
      <button
        type="button" disabled={pending || !valid}
        onClick={() => onSubmit({ quantity: qNum, total: price === '' ? null : Number(price) })}
        className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
      >
        {pending ? 'Adding…' : 'Add stock'}
      </button>
      <button
        type="button" disabled={pending} onClick={onCancel}
        className="rounded-lg px-2 py-1.5 text-xs font-medium text-gray-500 hover:text-gray-700"
      >
        Cancel
      </button>
    </div>
  );
}

const MAX_ITEMS = 5;
const TOAST_MS = 4000;

const SEVERITY_DOT = {
  high: 'bg-rose-500',
  medium: 'bg-amber-500',
  low: 'bg-gray-300',
};

function SeverityDot({ severity }) {
  return (
    <span
      className={`mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full ${SEVERITY_DOT[severity] || SEVERITY_DOT.low}`}
      aria-hidden="true"
    />
  );
}

function SparkIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5 shrink-0 text-primary-600" aria-hidden="true">
      <path
        d="M12 3v3m0 12v3m9-9h-3M6 12H3m14.24-6.24-2.12 2.12M8.88 15.12l-2.12 2.12m0-12.48 2.12 2.12m6.24 6.24 2.12 2.12"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <circle cx="12" cy="12" r="3.2" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true">
      <path
        d="M5 13l4 4L19 7"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function InsightIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="h-4 w-4 shrink-0 text-primary-500" aria-hidden="true">
      <path
        d="M12 3a5 5 0 0 0-3 9v2h6v-2a5 5 0 0 0-3-9Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M10 17.5h4M10.5 20h3" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default function AdvisorCard({ restaurantId }) {
  const [items, setItems] = useState([]);
  const [acknowledgments, setAcknowledgments] = useState([]);
  const [awareness, setAwareness] = useState(null);
  const [loading, setLoading] = useState(true);
  const [rowState, setRowState] = useState({}); // id -> { status: 'pending' | 'error', message }
  const [formId, setFormId] = useState(null); // id of the stock nudge whose restock form is open
  const [toast, setToast] = useState(null); // { type: 'success' | 'error', message }
  const toastTimer = useRef(null);

  useEffect(() => {
    if (!restaurantId) return undefined;
    let mounted = true;
    setLoading(true);
    fetchAdvisor(restaurantId)
      .then((data) => {
        if (!mounted) return;
        setItems(Array.isArray(data?.items) ? data.items : []);
        setAcknowledgments(Array.isArray(data?.acknowledgments) ? data.acknowledgments : []);
        setAwareness(data?.awareness || null);
      })
      .catch(() => {
        if (!mounted) return;
        setItems([]);
        setAcknowledgments([]);
        setAwareness(null);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => { mounted = false; };
  }, [restaurantId]);

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const showToast = useCallback((next) => {
    setToast(next);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  const clearRow = useCallback((id) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    setRowState((prev) => { const next = { ...prev }; delete next[id]; return next; });
  }, []);

  // After an action (restock/confirm) the advisor is stale — force a fresh recompute so the
  // 24h cache is overwritten and a page reload doesn't re-show the item we just fixed.
  const refetchFresh = useCallback(() => {
    fetchAdvisor(restaurantId, { refresh: true })
      .then((data) => {
        setItems(Array.isArray(data?.items) ? data.items : []);
        setAcknowledgments(Array.isArray(data?.acknowledgments) ? data.acknowledgments : []);
        setAwareness(data?.awareness || null);
      })
      .catch(() => { /* keep the optimistic state on failure */ });
  }, [restaurantId]);

  const handleAction = useCallback(async (item) => {
    setRowState((prev) => ({ ...prev, [item.id]: { status: 'pending' } }));
    try {
      await confirmAdvisorAction(restaurantId, item.action);
      clearRow(item.id);
      refetchFresh();
      showToast({ type: 'success', message: `Done — ${item.action.label}` });
    } catch (err) {
      const message = err?.response?.data?.error || 'Could not complete this action';
      setRowState((prev) => ({ ...prev, [item.id]: { status: 'error', message } }));
      showToast({ type: 'error', message });
    }
  }, [restaurantId, showToast, clearRow, refetchFresh]);

  // Stock nudges → real quick-purchase (adds stock via stockMutator + records cost).
  const handleRestock = useCallback(async (item, { quantity, total }) => {
    const p = item.action?.params || {};
    if (!p.ingredient_id) {
      showToast({ type: 'error', message: 'Missing ingredient — open Inventory to restock' });
      return;
    }
    setRowState((prev) => ({ ...prev, [item.id]: { status: 'pending' } }));
    try {
      const unitCost = total != null && quantity > 0 ? Math.round((total / quantity) * 100) / 100 : undefined;
      await quickPurchaseStock(restaurantId, {
        ingredientId: p.ingredient_id,
        quantity,
        unitCost,
        note: 'Restock from advisor',
      });
      setFormId(null);
      clearRow(item.id);
      refetchFresh();
      showToast({ type: 'success', message: `Added ${quantity} ${p.unit || ''} ${p.ingredient_name || ''}`.trim() });
    } catch (err) {
      const message = err?.response?.data?.error || 'Could not add stock';
      setRowState((prev) => ({ ...prev, [item.id]: { status: 'error', message } }));
      showToast({ type: 'error', message });
    }
  }, [restaurantId, showToast, clearRow, refetchFresh]);

  // Stock reorder → open the qty/price form; every other action stays one-tap.
  const openAction = useCallback((item) => {
    if (isStockAction(item.action)) setFormId((cur) => (cur === item.id ? null : item.id));
    else handleAction(item);
  }, [handleAction]);

  if (loading || (items.length === 0 && acknowledgments.length === 0 && !awareness?.summary)) return null;

  const visible = items.slice(0, MAX_ITEMS);

  return (
    <section className="mb-8 rounded-2xl border border-primary-100 bg-primary-50/40 p-4">
      {awareness?.summary && (
        <p className="mb-3 flex items-start gap-1.5 text-xs text-gray-500">
          <InsightIcon />
          <span>
            <span className="font-medium text-gray-600">Sling ne seekha:</span> {awareness.summary}
          </span>
        </p>
      )}

      <header className="mb-3 flex items-center gap-2">
        <SparkIcon />
        <div>
          <h2 className="text-sm font-semibold text-gray-900">What needs you today</h2>
          {visible.length > 0 && (
            <p className="text-xs text-gray-500">
              Top {visible.length} thing{visible.length !== 1 ? 's' : ''} worth a look
            </p>
          )}
        </div>
      </header>

      {acknowledgments.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {acknowledgments.map((ack, i) => (
            <li
              // eslint-disable-next-line react/no-array-index-key
              key={i}
              className="flex items-start gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
            >
              <CheckIcon />
              <span>{ack}</span>
            </li>
          ))}
        </ul>
      )}

      <ul className="space-y-2">
        {visible.map((item) => {
          const state = rowState[item.id];
          const isPending = state?.status === 'pending';
          return (
            <li
              key={item.id}
              className="rounded-xl bg-white px-3 py-2.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2">
                  <SeverityDot severity={item.severity} />
                  <p className="text-sm text-gray-800">{item.title}</p>
                </div>
                {item.action?.tool && (
                  <div className="shrink-0 text-right">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => openAction(item)}
                      className="whitespace-nowrap rounded-lg border border-primary-200 bg-primary-50 px-3 py-1.5 text-xs font-medium text-primary-700 hover:bg-primary-100 disabled:opacity-60"
                    >
                      {isPending ? 'Working…' : item.action.label}
                    </button>
                    {state?.status === 'error' && (
                      <p className="mt-1 text-[11px] text-rose-600">{state.message}</p>
                    )}
                  </div>
                )}
              </div>
              {formId === item.id && (
                <RestockForm
                  item={item}
                  pending={isPending}
                  onSubmit={(vals) => handleRestock(item, vals)}
                  onCancel={() => setFormId(null)}
                />
              )}
            </li>
          );
        })}
      </ul>

      {toast && (
        <p className={`mt-3 text-xs ${toast.type === 'success' ? 'text-emerald-700' : 'text-rose-600'}`}>
          {toast.message}
        </p>
      )}
    </section>
  );
}
