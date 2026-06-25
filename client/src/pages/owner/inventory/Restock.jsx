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

/* ─── Helpers ────────────────────────────────────────────────────────────── */

function daysUntilExpiry(dateStr) {
  if (!dateStr) return null;
  const diff = new Date(dateStr) - new Date();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

/**
 * Classify an ingredient row.
 * Returns 'out' | 'low' | null.
 * An item qualifies if:
 *   - currentStock === 0  (clearly out, regardless of par)
 *   - minimumStock > 0 and currentStock < minimumStock (below par)
 *   - minimumStock === 0 and suggestedMinimumStock exists (no par set but brain flagged it)
 */
function stockStatus(item) {
  if (item.currentStock === 0) return 'out';
  if (item.minimumStock > 0 && item.currentStock < item.minimumStock) return 'low';
  if (item.minimumStock === 0 && item.suggestedMinimumStock) return 'low';
  return null;
}

function deficit(item) {
  const par = item.minimumStock || 0;
  return Math.max(par - item.currentStock, 1);
}

/* ─── Sub-components ─────────────────────────────────────────────────────── */

function BelowParRow({ item, onAcceptPar, acceptingId }) {
  const status = stockStatus(item);
  const def = deficit(item);
  const hasSuggestion = !!item.suggestedMinimumStock;
  const isAccepting = acceptingId === item._id;

  return (
    <div
      className="flex flex-col gap-3 border-b border-gray-100 px-4 py-3.5 last:border-0 sm:flex-row sm:items-center sm:gap-4"
      data-testid={`restock-row-${item._id}`}
    >
      {/* Name + badges */}
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="truncate font-medium text-gray-900">{item.name}</span>
        {status === 'out' ? (
          <Badge variant="danger">OUT</Badge>
        ) : (
          <Badge variant="warning">LOW</Badge>
        )}
      </div>

      {/* Stock stats */}
      <div className="flex items-center gap-4 text-sm">
        {/* current vs par */}
        <div className="flex flex-col items-center leading-tight">
          <span className="text-xs text-gray-400">Current</span>
          <span className={`font-semibold tabular-nums ${status === 'out' ? 'text-red-600' : 'text-amber-600'}`}>
            {item.currentStock} {item.unit}
          </span>
        </div>
        <div className="text-gray-300">/</div>
        <div className="flex flex-col items-center leading-tight">
          <span className="text-xs text-gray-400">Par</span>
          <span className="font-semibold tabular-nums text-gray-700">
            {item.minimumStock > 0 ? `${item.minimumStock} ${item.unit}` : 'Not set'}
          </span>
        </div>
        {/* deficit */}
        <div className="flex flex-col items-center leading-tight">
          <span className="text-xs text-gray-400">Deficit</span>
          <span className="font-semibold tabular-nums text-gray-900">
            {def} {item.unit}
          </span>
        </div>
      </div>

      {/* Accept par action */}
      {hasSuggestion && (
        <div className="flex items-center gap-2">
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
  );
}

function ExpiringRow({ item }) {
  const days = daysUntilExpiry(item.expiryDate);
  const urgent = days !== null && days <= 2;

  return (
    <div className="flex items-center gap-4 border-b border-gray-100 px-4 py-3.5 last:border-0">
      <span className="flex-1 truncate font-medium text-gray-900">{item.name}</span>
      <span className="text-sm tabular-nums text-gray-600">
        {item.currentStock} {item.unit}
      </span>
      {days !== null && (
        <Badge variant={urgent ? 'danger' : 'warning'}>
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

  const expiringItems = allItems.filter((item) => {
    const days = daysUntilExpiry(item.expiryDate);
    return days !== null && days <= 7;
  });

  /* Bulk accept condition: ≥1 item with minimumStock === 0 AND suggestedMinimumStock exists */
  const hasBulkSuggestions = belowParItems.some(
    (item) => item.minimumStock === 0 && item.suggestedMinimumStock
  );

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
    const prefillItems = belowParItems.map((item) => ({
      ingredientId: item._id,
      name: item.name,
      qty: deficit(item),
    }));
    navigate('/inventory/order', { state: { prefillItems } });
  };

  /* ─── Render ──────────────────────────────────────────────────────────── */

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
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
          belowParItems.length > 0 ? (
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
