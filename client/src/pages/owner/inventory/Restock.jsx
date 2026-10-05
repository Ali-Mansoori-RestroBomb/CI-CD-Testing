/**
 * Restock — low/out + expiring items with accept-par and start-order handoff.
 *
 * Design: orange primary #ea580c (primary-* tokens), gray neutrals,
 * amber LOW / red OUT badges. Inline SVG icons, no emoji.
 * ui-ux-pro-max: flat/clean, data-dense operational dashboard style.
 *
 * Sections:
 *   1. Bulk Accept-all banner  — orange, shown when ≥1 unset-par item has
 *      a Brain suggestion. Calls acceptAllSuggestedPars(rid, true).
 *   2. Below par / Out          — sorted out-first; each row shows
 *      name · current vs par · deficit badge · OUT|LOW badge.
 *      Per-item "Accept suggested par" appears when suggestedMinimumStock exists.
 *   3. Expiring soon            — items with expiry within 7 days.
 *   4. Start order CTA          — navigates to /inventory/order with
 *      { state: { prefillItems: [{ ingredientId, name, qty }] } }
 *      where qty = max(par - current, 1).
 *
 * Data: getUnifiedInventory → items[].{currentStock, minimumStock,
 * suggestedMinimumStock, expiryDate, unit}; summary.{belowPar, expiring}.
 */

import { useEffect, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import {
  getUnifiedInventory,
  acceptSuggestedPar,
  acceptAllSuggestedPars,
} from '../../../api/inventory.js';
import PageHeader from '../../../components/ui/PageHeader.jsx';
import Button from '../../../components/ui/Button.jsx';
import Card from '../../../components/ui/Card.jsx';
import Badge from '../../../components/ui/Badge.jsx';
import Skeleton from '../../../components/ui/Skeleton.jsx';
import { stockStatus } from './stockStatus.js';

/* ─── Inline SVG icons ───────────────────────────────────────────────────── */

function IconArrowLeft() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

function IconTruck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-5 w-5" aria-hidden>
      <rect x="1" y="3" width="15" height="13" rx="1" />
      <path d="M16 8h4l3 3v5h-7V8z" />
      <circle cx="5.5" cy="18.5" r="2.5" />
      <circle cx="18.5" cy="18.5" r="2.5" />
    </svg>
  );
}

function IconCheck() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"
      strokeLinejoin="round" className="h-3.5 w-3.5" aria-hidden>
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function IconAlertTriangle() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-5 w-5 flex-shrink-0" aria-hidden>
      <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}

function IconCalendar() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-5 w-5 flex-shrink-0" aria-hidden>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

function IconShoppingCart() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <circle cx="9" cy="21" r="1" />
      <circle cx="20" cy="21" r="1" />
      <path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6" />
    </svg>
  );
}

function IconSpark() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"
      stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"
      strokeLinejoin="round" className="h-4 w-4 flex-shrink-0" aria-hidden>
      <path d="M12 2L15.09 8.26L22 9.27L17 14.14L18.18 21.02L12 17.77L5.82 21.02L7 14.14L2 9.27L8.91 8.26L12 2Z" />
    </svg>
  );
}

function IconBrain() {
  return (
    <svg className="h-3.5 w-3.5 text-violet-400" fill="none" viewBox="0 0 24 24"
      stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
    </svg>
  );
}

/* ─── Helpers ────────────────────────────────────────────────────────────── */

function daysUntilExpiry(dateStr) {
  if (!dateStr) return null;
  const diff = new Date(dateStr) - new Date();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

// Classification is the shared rule in ./stockStatus.js (mirrors the server's
// utils/restockStatus.js, which drives the Restock tile count) — BUG-014.

/**
 * No par set, but the Brain has suggested one. Not OUT/LOW under the shared
 * rule (same as inventory v2: no par ⇒ never low), so it is not counted as
 * "needs restocking" — but the owner still needs to see it here to accept the
 * suggestion, so it gets its own section.
 */
function needsPar(item) {
  return (
    stockStatus(item) === null &&
    item.currentStock != null &&
    !(item.minimumStock > 0) &&
    item.suggestedMinimumStock > 0
  );
}

function deficit(item) {
  const par = item.minimumStock || 0;
  return Math.max(par - item.currentStock, 1);
}

/**
 * Compute suggested order quantity.
 * target = brain's learned reorder LEVEL (suggestedMinimumStock) when present,
 *          else the owner's manual par (minimumStock).
 * Suggested order qty = how much to buy to restore stock up to that level.
 * Returns { suggestedOrderQty, fromBrain, hasTarget }.
 */
function suggestedOrder(item) {
  const hasBrain = item.suggestedMinimumStock != null && item.suggestedMinimumStock > 0;
  const hasManualPar = item.minimumStock > 0;
  const target = hasBrain
    ? item.suggestedMinimumStock
    : (item.minimumStock || 0);
  const hasTarget = target > 0;
  const suggestedOrderQty = hasTarget
    ? Math.max(0, Math.ceil(target - (item.currentStock || 0)))
    : 0;
  return { suggestedOrderQty, fromBrain: hasBrain, hasTarget };
}

/* ─── Sub-components ─────────────────────────────────────────────────────── */

function BelowParRow({ item, onAcceptPar, acceptingId }) {
  const status = stockStatus(item);
  const def = deficit(item);
  const hasSuggestion = !!item.suggestedMinimumStock;
  const isAccepting = acceptingId === item._id;
  const { suggestedOrderQty, fromBrain, hasTarget } = suggestedOrder(item);

  // One shared column template for every row (lg+; stacked below that): name | fixed-width stats |
  // suggestion + accept. Each row used to be a free flex row whose columns sized
  // to their own content, so Current/Par/Deficit and the suggestion text started
  // at a different x on every line, and rows with an Accept button pushed the
  // rest sideways.
  return (
    <div
      className="flex flex-col gap-3 border-b border-gray-100 px-4 py-3.5 last:border-0 lg:grid lg:grid-cols-[minmax(0,1fr)_15rem_minmax(0,1fr)] lg:items-center lg:gap-4"
      data-testid={`restock-row-${item._id}`}
    >
      {/* Name + badges */}
      <div className="flex min-w-0 items-start gap-2">
        <span className="min-w-0 break-words font-medium text-gray-900" title={item.name}>{item.name}</span>
        <span className="shrink-0">
          {status === 'out' ? (
            <Badge variant="danger">OUT</Badge>
          ) : status === 'low' ? (
            <Badge variant="warning">LOW</Badge>
          ) : (
            <Badge variant="neutral">NO PAR</Badge>
          )}
        </span>
      </div>

      {/* Stock stats — current vs par, then deficit; fixed 3-col grid so the
          figures line up row to row */}
      <div className="grid max-w-sm grid-cols-3 gap-3 text-sm lg:max-w-none">
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="text-xs text-gray-400">Current</span>
          <span className={`font-semibold tabular-nums ${status === 'out' ? 'text-red-600' : status === 'low' ? 'text-amber-600' : 'text-gray-700'}`}>
            {item.currentStock} {item.unit}
          </span>
        </div>
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="text-xs text-gray-400">Par</span>
          <span className="font-semibold tabular-nums text-gray-700">
            {item.minimumStock > 0 ? `${item.minimumStock} ${item.unit}` : 'Not set'}
          </span>
        </div>
        <div className="flex min-w-0 flex-col leading-tight">
          <span className="text-xs text-gray-400">Deficit</span>
          <span className="font-semibold tabular-nums text-gray-900">
            {status ? `${def} ${item.unit}` : '—'}
          </span>
        </div>
      </div>

      {/* Suggested order quantity + accept-par action, stacked in one column */}
      <div className="flex min-w-0 flex-col items-start gap-2 leading-tight">
        {hasTarget && suggestedOrderQty > 0 ? (
          fromBrain ? (
            /* AI-derived: violet brain icon + tooltip */
            <span
              className="inline-flex items-center gap-1 text-xs text-violet-500"
              title="AI reorder level from your usage pattern"
              data-testid={`suggested-order-${item._id}`}
            >
              <IconBrain />
              <span>
                Suggested order:{' '}
                <strong className="tabular-nums">
                  {suggestedOrderQty} {item.unit}
                </strong>
              </span>
            </span>
          ) : (
            /* Manual par: plain, no AI tag */
            <span
              className="text-xs text-gray-500"
              data-testid={`suggested-order-${item._id}`}
            >
              Suggested order:{' '}
              <strong className="tabular-nums text-gray-700">
                {suggestedOrderQty} {item.unit}
              </strong>{' '}
              <span className="text-gray-400">(to par)</span>
            </span>
          )
        ) : !hasTarget ? (
          /* No target at all: soft hint */
          <span className="text-xs text-gray-400 italic" data-testid={`suggested-order-${item._id}`}>
            Set a reorder level to get order suggestions
          </span>
        ) : null}

        {/* Accept par action */}
        {hasSuggestion && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span className="text-xs text-gray-500">
              Suggested par: <strong>{item.suggestedMinimumStock} {item.unit}</strong>
            </span>
            <button
              type="button"
              disabled={isAccepting}
              onClick={() => onAcceptPar(item._id)}
              className="inline-flex items-center gap-1 rounded-md border border-primary-200 bg-primary-50 px-2.5 py-1 text-xs font-medium text-primary-700 transition duration-150 hover:bg-primary-100 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-1 disabled:opacity-60 cursor-pointer"
              aria-label={`Accept suggested par for ${item.name}`}
            >
              <IconCheck />
              Accept suggested par
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function ExpiringRow({ item }) {
  const days = daysUntilExpiry(item.expiryDate);
  const urgent = days !== null && days <= 2;

  return (
    <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-3.5 last:border-0 sm:gap-4">
      <span className="min-w-0 flex-1 break-words font-medium text-gray-900" title={item.name}>{item.name}</span>
      <span className="shrink-0 text-sm tabular-nums text-gray-600">
        {item.currentStock} {item.unit}
      </span>
      {days !== null && (
        <Badge variant={urgent ? 'danger' : 'warning'} className="shrink-0">
          {days <= 0 ? 'Expired' : days === 1 ? '1 day left' : `${days} days left`}
        </Badge>
      )}
    </div>
  );
}

/* ─── Main Component ─────────────────────────────────────────────────────── */

export default function Restock() {
  const restaurant = useRestaurant();
  const navigate = useNavigate();
  const rid = restaurant?._id;

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [acceptingId, setAcceptingId] = useState(null);
  const [acceptingAll, setAcceptingAll] = useState(false);

  const fetchData = useCallback(() => {
    if (!rid) return;
    setLoading(true);
    setError(null);
    getUnifiedInventory(rid)
      .then((res) => setData(res.data))
      .catch(() => setError('Failed to load restock data'))
      .finally(() => setLoading(false));
  }, [rid]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  /* Classify items */
  const allIngredients = data?.ingredients ?? [];
  const allPreparations = data?.preparations ?? [];
  const allItems = [...allIngredients, ...allPreparations];

  const belowParItems = allItems
    .filter((item) => stockStatus(item) !== null)
    .sort((a, b) => {
      // OUT first, then LOW
      const sa = stockStatus(a) === 'out' ? 0 : 1;
      const sb = stockStatus(b) === 'out' ? 0 : 1;
      return sa - sb;
    });

  const parSuggestionItems = allItems.filter(needsPar);

  const expiringItems = allItems.filter((item) => {
    const days = daysUntilExpiry(item.expiryDate);
    return days !== null && days <= 7;
  });

  /* Bulk accept condition: ≥1 item with minimumStock === 0 AND suggestedMinimumStock exists */
  const hasBulkSuggestions =
    parSuggestionItems.length > 0 ||
    belowParItems.some((item) => item.minimumStock === 0 && item.suggestedMinimumStock);

  /* Handlers */
  const handleAcceptPar = async (ingredientId) => {
    setAcceptingId(ingredientId);
    try {
      await acceptSuggestedPar(rid, ingredientId);
      fetchData();
    } finally {
      setAcceptingId(null);
    }
  };

  const handleAcceptAll = async () => {
    setAcceptingAll(true);
    try {
      await acceptAllSuggestedPars(rid, true);
      fetchData();
    } finally {
      setAcceptingAll(false);
    }
  };

  const handleStartOrder = () => {
    const prefillItems = belowParItems.map((item) => {
      const { suggestedOrderQty } = suggestedOrder(item);
      // Use suggested order qty; fall back to deficit when suggestedOrderQty is 0
      const qty = suggestedOrderQty > 0 ? suggestedOrderQty : deficit(item);
      return { ingredientId: item._id, name: item.name, qty };
    });
    // No-par items below the Brain's suggested level still belong on the order.
    for (const item of parSuggestionItems) {
      const { suggestedOrderQty } = suggestedOrder(item);
      if (suggestedOrderQty > 0) {
        prefillItems.push({ ingredientId: item._id, name: item.name, qty: suggestedOrderQty });
      }
    }
    navigate('/inventory/order', { state: { prefillItems } });
  };

  /* ─── Render ──────────────────────────────────────────────────────────── */

  return (
    <div className="w-full px-4 py-6 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="mb-1 flex items-center gap-2">
        <button
          type="button"
          onClick={() => navigate('/inventory')}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-sm text-gray-500 transition hover:bg-gray-100 hover:text-gray-800 focus:outline-none focus:ring-2 focus:ring-primary-500 cursor-pointer"
          aria-label="Back to Inventory"
        >
          <IconArrowLeft />
          Inventory
        </button>
      </div>

      <PageHeader
        title="Restock"
        description={
          loading
            ? 'Loading...'
            : `${belowParItems.length} item${belowParItems.length === 1 ? '' : 's'} need restocking`
        }
        actions={
          belowParItems.length > 0 || parSuggestionItems.length > 0 ? (
            <Button
              variant="primary"
              onClick={handleStartOrder}
              disabled={loading}
              className="gap-1.5"
            >
              <IconShoppingCart />
              Start order
            </Button>
          ) : null
        }
      />

      {/* Error state */}
      {error && (
        <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Skeleton loading */}
      {loading && (
        <div className="space-y-4">
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-40 w-full rounded-xl" />
        </div>
      )}

      {!loading && !error && (
        <>
          {/* ── Bulk Accept-all banner ──────────────────────────────────── */}
          {hasBulkSuggestions && (
            <div className="mb-5 flex flex-col gap-3 rounded-xl border border-primary-200 bg-primary-50 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 text-primary-600">
                  <IconSpark />
                </span>
                <div>
                  <p className="font-semibold text-primary-900 text-sm">
                    Brain-suggested par levels available
                  </p>
                  <p className="mt-0.5 text-xs text-primary-700">
                    Accept all suggestions to set par levels for items with no par set.
                  </p>
                </div>
              </div>
              <Button
                variant="primary"
                size="sm"
                loading={acceptingAll}
                onClick={handleAcceptAll}
                className="shrink-0"
              >
                Accept all
              </Button>
            </div>
          )}

          {/* ── Below par / Out section ─────────────────────────────────── */}
          {belowParItems.length > 0 ? (
            <Card padding="none" className="mb-5">
              <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
                <span className="text-amber-600">
                  <IconAlertTriangle />
                </span>
                <h2 className="font-semibold text-gray-800 text-sm">
                  Below par / Out ({belowParItems.length})
                </h2>
              </div>
              <div>
                {belowParItems.map((item) => (
                  <BelowParRow
                    key={item._id}
                    item={item}
                    onAcceptPar={handleAcceptPar}
                    acceptingId={acceptingId}
                  />
                ))}
              </div>
            </Card>
          ) : (
            <Card className="mb-5">
              <div className="py-6 text-center">
                <p className="font-medium text-gray-700">All stock is above par</p>
                <p className="mt-1 text-sm text-gray-500">No items need restocking right now.</p>
              </div>
            </Card>
          )}

          {/* ── No par set, Brain has a suggestion ─────────────────────────
              Not counted as "need restocking" (no par ⇒ never low, same as
              inventory v2), but listed so the suggestion can be accepted. */}
          {parSuggestionItems.length > 0 && (
            <Card padding="none" className="mb-5">
              <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
                <span className="text-primary-600">
                  <IconSpark />
                </span>
                <h2 className="font-semibold text-gray-800 text-sm">
                  No par set ({parSuggestionItems.length})
                </h2>
              </div>
              <div>
                {parSuggestionItems.map((item) => (
                  <BelowParRow
                    key={item._id}
                    item={item}
                    onAcceptPar={handleAcceptPar}
                    acceptingId={acceptingId}
                  />
                ))}
              </div>
            </Card>
          )}

          {/* ── Expiring soon section ───────────────────────────────────── */}
          {expiringItems.length > 0 && (
            <Card padding="none" className="mb-5">
              <div className="flex items-center gap-2 border-b border-gray-100 px-4 py-3">
                <span className="text-amber-500">
                  <IconCalendar />
                </span>
                <h2 className="font-semibold text-gray-800 text-sm">
                  Expiring soon ({expiringItems.length})
                </h2>
              </div>
              <div>
                {expiringItems.map((item) => (
                  <ExpiringRow key={item._id} item={item} />
                ))}
              </div>
            </Card>
          )}

        </>
      )}
    </div>
  );
}
