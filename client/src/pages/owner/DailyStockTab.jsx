import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { getExpectedStock } from '../../api/brain.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../config/plans.js';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';

/* ─── constants ─────────────────────────────────────────────────────────── */

const VARIANCE_REASONS = [
  { value: 'wastage', label: 'Wastage' },
  { value: 'theft', label: 'Theft' },
  { value: 'spillage', label: 'Spillage' },
  { value: 'measurement_error', label: 'Measurement Error' },
  { value: 'unrecorded_usage', label: 'Unrecorded Usage' },
  { value: 'received_unlogged', label: 'Received (Unlogged)' },
  { value: 'other', label: 'Other' },
];

/** Hide native number spinners while keeping type="number" for mobile keyboards */
const NO_SPINNER =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

function todayISO() {
  const d = new Date();
  return d.toISOString().slice(0, 10);
}

function fmtDate(iso) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function varianceColor(v) {
  if (v === null || v === undefined || v === '') return 'text-gray-400';
  const n = Number(v);
  if (n === 0) return 'text-emerald-600 font-medium';
  if (n < 0) return 'text-red-600 font-semibold';
  return 'text-amber-600 font-semibold';
}

function varianceBg(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (n === 0) return 'bg-emerald-50';
  if (n < 0) return 'bg-red-50';
  return 'bg-amber-50';
}

/* ─── ChevronIcon ────────────────────────────────────────────────────────── */
function ChevronIcon({ open }) {
  return (
    <svg
      className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

/* ─── VarianceReasonSelect ───────────────────────────────────────────────── */
function VarianceReasonSelect({ value, onChange, disabled, required }) {
  return (
    <select
      value={value || ''}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      className={`w-full rounded-md border px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-50 disabled:text-gray-400 ${
        required && !value
          ? 'border-red-300 bg-red-50'
          : 'border-gray-300 bg-white text-gray-700'
      }`}
    >
      <option value="">— select reason —</option>
      {VARIANCE_REASONS.map((r) => (
        <option key={r.value} value={r.value}>
          {r.label}
        </option>
      ))}
    </select>
  );
}

/* ─── BrainExpectedCell ──────────────────────────────────────────────────── */
function brainTooltip(brain) {
  if (!brain) return 'Learning this ingredient';
  if (brain.confidence === 'insufficient_data') return 'Still learning this ingredient';
  const conf = brain.confidence === 'high' ? 'high' : brain.confidence === 'medium' ? 'medium' : 'low';
  return `Based on 4 weeks of usage patterns + today's orders so far. Confidence: ${conf}.`;
}

function BrainExpectedCell({ brain, unit, compact = false }) {
  if (!brain || brain.expected_stock_now == null) {
    return <span className={compact ? 'text-gray-300 text-sm' : 'text-gray-300'} title="Still learning this ingredient">—</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 tabular-nums text-gray-700" title={brainTooltip(brain)}>
      <span>{brain.expected_stock_now}{unit ? ` ${unit}` : ''}</span>
      {brain.likely_variance ? (
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-amber-500" aria-label="Likely variance" />
      ) : null}
    </span>
  );
}

/* ─── DesktopRow ─────────────────────────────────────────────────────────── */
function DesktopRow({ entry, brain, showBrain, submitted, onClosingBlur, onReasonChange, saving }) {
  const [localClosing, setLocalClosing] = useState(
    entry.closingStock != null ? String(entry.closingStock) : ''
  );

  // Sync if parent entry changes (e.g. after save response)
  useEffect(() => {
    setLocalClosing(entry.closingStock != null ? String(entry.closingStock) : '');
  }, [entry.closingStock]);

  const hasVariance =
    entry.variance !== null && entry.variance !== undefined && Number(entry.variance) !== 0;

  return (
    <tr className={`border-b border-gray-100 hover:bg-gray-50 ${varianceBg(entry.variance)}`}>
      {/* Ingredient */}
      <td className="py-2.5 pl-4 pr-3 text-sm text-gray-900 font-medium">{entry.ingredientName}</td>
      {/* Unit */}
      <td className="px-3 py-2.5 text-sm text-gray-500 tabular-nums">{entry.ingredientUnit}</td>
      {/* Opening */}
      <td className="px-3 py-2.5 text-sm tabular-nums text-gray-700">
        {entry.openingStock != null ? entry.openingStock : <span className="text-gray-300">—</span>}
      </td>
      {/* Closing */}
      <td className="px-3 py-2.5">
        {submitted ? (
          <span className="text-sm tabular-nums text-gray-700">
            {entry.closingStock != null ? entry.closingStock : <span className="text-gray-300">—</span>}
          </span>
        ) : (
          <input
            type="number"
            step="any"
            min="0"
            value={localClosing}
            onChange={(e) => setLocalClosing(e.target.value)}
            onBlur={() => {
              if (localClosing !== String(entry.closingStock ?? '')) {
                onClosingBlur(entry.ingredientId, localClosing);
              }
            }}
            disabled={saving}
            placeholder="0"
            className={`w-24 rounded-md border border-gray-300 px-2 py-1.5 text-sm tabular-nums focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-50 ${NO_SPINNER}`}
          />
        )}
      </td>
      {/* Expected */}
      <td className="px-3 py-2.5 text-sm tabular-nums text-gray-500">
        {entry.systemExpected != null ? entry.systemExpected : <span className="text-gray-300">—</span>}
      </td>
      {/* Brain expected */}
      {showBrain && (
        <td className="px-3 py-2.5 text-sm tabular-nums">
          <BrainExpectedCell brain={brain} unit={entry.ingredientUnit} />
        </td>
      )}
      {/* Variance */}
      <td className={`px-3 py-2.5 text-sm tabular-nums ${varianceColor(entry.variance)}`}>
        {entry.variance != null ? (
          <span>
            {Number(entry.variance) > 0 ? '+' : ''}
            {entry.variance}
          </span>
        ) : (
          <span className="text-gray-300">—</span>
        )}
      </td>
      {/* Reason */}
      <td className="py-2.5 pl-3 pr-4 min-w-[160px]">
        {hasVariance ? (
          submitted ? (
            <span className="text-sm text-gray-700">
              {VARIANCE_REASONS.find((r) => r.value === entry.varianceReason)?.label ||
                entry.varianceReason ||
                <span className="text-gray-300">—</span>}
            </span>
          ) : (
            <VarianceReasonSelect
              value={entry.varianceReason}
              onChange={(val) => onReasonChange(entry.ingredientId, val)}
              disabled={saving}
              required={hasVariance && !entry.varianceReason}
            />
          )
        ) : (
          <span className="text-gray-300 text-sm">—</span>
        )}
      </td>
    </tr>
  );
}

/* ─── MobileCard ─────────────────────────────────────────────────────────── */
function MobileCard({ entry, brain, showBrain, submitted, onClosingBlur, onReasonChange, saving }) {
  const [localClosing, setLocalClosing] = useState(
    entry.closingStock != null ? String(entry.closingStock) : ''
  );

  useEffect(() => {
    setLocalClosing(entry.closingStock != null ? String(entry.closingStock) : '');
  }, [entry.closingStock]);

  const hasVariance =
    entry.variance !== null && entry.variance !== undefined && Number(entry.variance) !== 0;

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium text-gray-900 text-sm">{entry.ingredientName}</p>
          <p className="text-xs text-gray-400 mt-0.5">{entry.ingredientUnit}</p>
        </div>
        {entry.variance != null && (
          <span className={`text-sm tabular-nums font-semibold ${varianceColor(entry.variance)}`}>
            {Number(entry.variance) > 0 ? '+' : ''}
            {entry.variance}
          </span>
        )}
      </div>

      <div className="mt-3 grid grid-cols-3 gap-3 text-center">
        <div>
          <p className="text-xs text-gray-400 mb-1">Opening</p>
          <p className="text-sm tabular-nums text-gray-700">
            {entry.openingStock != null ? entry.openingStock : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-gray-400 mb-1">Closing</p>
          {submitted ? (
            <p className="text-sm tabular-nums text-gray-700">
              {entry.closingStock != null ? entry.closingStock : '—'}
            </p>
          ) : (
            <input
              type="number"
              step="any"
              min="0"
              value={localClosing}
              onChange={(e) => setLocalClosing(e.target.value)}
              onBlur={() => {
                if (localClosing !== String(entry.closingStock ?? '')) {
                  onClosingBlur(entry.ingredientId, localClosing);
                }
              }}
              disabled={saving}
              placeholder="0"
              className={`w-full rounded-md border border-gray-300 px-2 py-1.5 text-sm tabular-nums text-center focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-50 ${NO_SPINNER}`}
            />
          )}
        </div>
        <div>
          <p className="text-xs text-gray-400 mb-1">Expected</p>
          <p className="text-sm tabular-nums text-gray-500">
            {entry.systemExpected != null ? entry.systemExpected : '—'}
          </p>
        </div>
      </div>

      {showBrain && (
        <div className="mt-3 rounded-md bg-gray-50 px-3 py-2 flex items-center justify-between">
          <span className="text-xs text-gray-500">Brain expected</span>
          <BrainExpectedCell brain={brain} unit={entry.ingredientUnit} compact />
        </div>
      )}

      {hasVariance && (
        <div className="mt-3">
          {submitted ? (
            <p className="text-xs text-gray-600">
              Reason:{' '}
              <span className="font-medium">
                {VARIANCE_REASONS.find((r) => r.value === entry.varianceReason)?.label ||
                  entry.varianceReason ||
                  '—'}
              </span>
            </p>
          ) : (
            <div>
              <p className="text-xs text-gray-500 mb-1">Variance reason</p>
              <VarianceReasonSelect
                value={entry.varianceReason}
                onChange={(val) => onReasonChange(entry.ingredientId, val)}
                disabled={saving}
                required={hasVariance && !entry.varianceReason}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── CategorySection ────────────────────────────────────────────────────── */
function CategorySection({ category, entries, brainMap, showBrain, submitted, onClosingBlur, onReasonChange, saving }) {
  const [open, setOpen] = useState(true);

  return (
    <div className="mb-4">
      {/* Header */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between rounded-lg border border-gray-200 bg-gray-50 px-4 py-2.5 text-left hover:bg-gray-100 transition-colors"
      >
        <span className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
          {category}
        </span>
        <div className="flex items-center gap-2">
          <span className="text-xs text-gray-400">{entries.length} item{entries.length !== 1 ? 's' : ''}</span>
          <ChevronIcon open={open} />
        </div>
      </button>

      {open && (
        <>
          {/* Desktop table */}
          <div className="hidden sm:block overflow-x-auto border border-t-0 border-gray-200 rounded-b-lg">
            <table className="min-w-full divide-y divide-gray-100">
              <thead>
                <tr className="bg-white">
                  <th className="py-2 pl-4 pr-3 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Ingredient</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Unit</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Opening</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Closing</th>
                  <th className="px-3 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Expected</th>
                  {showBrain && (
                    <th className="px-3 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide" title="AI forecast from 4-week usage pattern">
                      Brain expected
                    </th>
                  )}
                  <th className="px-3 py-2 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Variance</th>
                  <th className="py-2 pl-3 pr-4 text-left text-xs font-semibold text-gray-500 uppercase tracking-wide">Reason</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <DesktopRow
                    key={entry.ingredientId}
                    entry={entry}
                    brain={brainMap?.[entry.ingredientId]}
                    showBrain={showBrain}
                    submitted={submitted}
                    onClosingBlur={onClosingBlur}
                    onReasonChange={onReasonChange}
                    saving={saving}
                  />
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="sm:hidden mt-2 space-y-3">
            {entries.map((entry) => (
              <MobileCard
                key={entry.ingredientId}
                entry={entry}
                brain={brainMap?.[entry.ingredientId]}
                showBrain={showBrain}
                submitted={submitted}
                onClosingBlur={onClosingBlur}
                onReasonChange={onReasonChange}
                saving={saving}
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

/* ─── AlertCard ──────────────────────────────────────────────────────────── */

const SEVERITY_STYLES = {
  critical: 'border-red-200 bg-red-50',
  warning: 'border-amber-200 bg-amber-50',
  info: 'border-blue-200 bg-blue-50',
};

const SEVERITY_BAR = {
  critical: 'bg-red-500',
  warning: 'bg-amber-500',
  info: 'bg-blue-500',
};

const ALERT_TYPE_LABELS = {
  expiring: 'Expiring',
  low_stock: 'Low Stock',
  overstock: 'Overstock',
  waste_pattern: 'Waste Pattern',
};

function AlertCard({ alert, isOwner, onAction, actionLoading }) {
  const [showOffer, setShowOffer] = useState(false);
  const hasOffer = alert.offer?.menuItems?.length > 0;
  const busy = actionLoading === alert._id;

  return (
    <div className={`rounded-xl border overflow-hidden ${SEVERITY_STYLES[alert.severity] || SEVERITY_STYLES.info}`}>
      <div className="flex">
        <div className={`w-1.5 shrink-0 ${SEVERITY_BAR[alert.severity] || SEVERITY_BAR.info}`} />
        <div className="flex-1 px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-semibold text-gray-900">{alert.ingredientName}</span>
                <span className="rounded-full bg-white/80 border border-gray-200 px-2 py-0.5 text-[11px] font-medium text-gray-600">
                  {ALERT_TYPE_LABELS[alert.alertType] || alert.alertType}
                </span>
              </div>
              {alert.suggestedAction && (
                <p className="mt-1 text-xs text-gray-600">{alert.suggestedAction}</p>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => onAction(alert._id, { method: 'patch', path: 'mark-acted' })}
                disabled={busy}
                className="rounded-md px-2 py-1 text-xs text-gray-500 hover:bg-white/60 disabled:opacity-50"
              >
                Done
              </button>
              <button
                onClick={() => onAction(alert._id, { method: 'patch', path: 'dismiss' })}
                disabled={busy}
                className="rounded-md px-2 py-1 text-xs text-gray-400 hover:bg-white/60 disabled:opacity-50"
              >
                Dismiss
              </button>
            </div>
          </div>

          {hasOffer && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setShowOffer((o) => !o)}
                className="text-xs font-medium text-primary-600 hover:underline"
              >
                {showOffer ? 'Hide offer suggestion' : 'View offer suggestion'}
              </button>

              {showOffer && (
                <div className="mt-2 rounded-lg border border-gray-200 bg-white p-3">
                  <p className="text-sm font-semibold text-gray-900">{alert.offer.title}</p>
                  {alert.offer.description && (
                    <p className="mt-0.5 text-xs text-gray-500">{alert.offer.description}</p>
                  )}
                  <div className="mt-2 space-y-1">
                    {alert.offer.menuItems.map((item) => (
                      <div key={item.menuItemId} className="flex items-center justify-between text-xs">
                        <span className="text-gray-700">{item.name}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-gray-400 line-through">₹{item.originalPrice}</span>
                          <span className="font-medium text-emerald-600">
                            ₹{Math.round(item.originalPrice * (1 - (alert.offer.discountPercent || 15) / 100))}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      onClick={() => onAction(alert._id, { method: 'post', path: 'create-deal' })}
                      disabled={busy}
                      className="rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-50"
                    >
                      Create Deal
                    </button>
                    {isOwner && (
                      <>
                        <button
                          onClick={() => onAction(alert._id, { method: 'post', path: 'send-whatsapp' })}
                          disabled={busy}
                          className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                        >
                          Send WhatsApp
                        </button>
                        <button
                          onClick={() => onAction(alert._id, { method: 'post', path: 'create-deal-and-whatsapp' })}
                          disabled={busy}
                          className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                        >
                          Both
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ─── Main component ─────────────────────────────────────────────────────── */
export default function DailyStockTab({ restaurantId }) {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const isOwner = user?.role === 'owner';

  const [date, setDate] = useState(todayISO);
  const [record, setRecord] = useState(null); // { _id, status, entries, categories }
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const [actionError, setActionError] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [alertActionLoading, setAlertActionLoading] = useState(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);
  const [brainMap, setBrainMap] = useState({});

  const brainEligible = hasPlanFeature(restaurant, 'brainExpectedStock');
  const showBrain = brainEligible && date === todayISO();

  /* fetch record for selected date */
  const fetchRecord = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await axios.get(
        `/restaurants/${restaurantId}/inventory/daily-stock/${date}`
      );
      setRecord(data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to load stock register.');
      setRecord(null);
    } finally {
      setLoading(false);
    }
  }, [restaurantId, date]);

  useEffect(() => {
    fetchRecord();
  }, [fetchRecord]);

  const fetchAlerts = useCallback(async () => {
    if (!restaurantId) return;
    setAlertsLoading(true);
    try {
      const { data } = await axios.get(`/restaurants/${restaurantId}/inventory/alerts`);
      setAlerts(data.alerts || []);
    } catch {
      setAlerts([]);
    } finally {
      setAlertsLoading(false);
    }
  }, [restaurantId]);

  useEffect(() => {
    fetchAlerts();
  }, [fetchAlerts]);

  /* Brain-expected forecast — today only, when eligible */
  useEffect(() => {
    if (!showBrain || !restaurantId || !record?.entries?.length) {
      setBrainMap({});
      return;
    }
    let cancelled = false;
    const ids = (record.entries || []).map((e) => e.ingredientId).filter(Boolean);
    getExpectedStock(restaurantId, ids)
      .then(({ data }) => {
        if (cancelled) return;
        const map = {};
        for (const item of data?.items || []) {
          map[item.ingredient_id] = item;
        }
        setBrainMap(map);
      })
      .catch(() => { if (!cancelled) setBrainMap({}); });
    return () => { cancelled = true; };
  }, [restaurantId, showBrain, record?.entries?.length]);

  async function handleAlertAction(alertId, action) {
    setAlertActionLoading(alertId);
    try {
      await axios[action.method](
        `/restaurants/${restaurantId}/inventory/alerts/${alertId}/${action.path}`
      );
      await fetchAlerts();
    } catch {
      // Silently fail — alert stays visible
    } finally {
      setAlertActionLoading(null);
    }
  }

  /* group entries by category */
  const grouped = (() => {
    if (!record) return [];
    const catMap = {};
    (record.categories || []).forEach((c) => {
      catMap[c._id] = { name: c.name, sortOrder: c.sortOrder, entries: [] };
    });
    // uncategorised bucket
    const UNCATEGORISED = '__uncategorised__';
    catMap[UNCATEGORISED] = { name: 'Uncategorised', sortOrder: 9999, entries: [] };

    (record.entries || []).forEach((e) => {
      const key = e.categoryId && catMap[e.categoryId] ? e.categoryId : UNCATEGORISED;
      catMap[key].entries.push(e);
    });

    return Object.values(catMap)
      .filter((g) => g.entries.length > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  })();

  const submitted = record?.status === 'submitted';

  /* validation helpers */
  const allClosingFilled = (record?.entries || []).every(
    (e) => e.closingStock !== null && e.closingStock !== undefined && e.closingStock !== ''
  );
  const allVarianceReasonsFilled = (record?.entries || [])
    .filter((e) => e.variance !== null && e.variance !== undefined && Number(e.variance) !== 0)
    .every((e) => !!e.varianceReason);
  const canSubmit = allClosingFilled && allVarianceReasonsFilled;

  /* optimistic local state update helper */
  function updateEntryLocal(ingredientId, patch) {
    setRecord((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        entries: prev.entries.map((e) =>
          e.ingredientId === ingredientId ? { ...e, ...patch } : e
        ),
      };
    });
  }

  /* auto-save closing stock on blur */
  async function handleClosingBlur(ingredientId, rawValue) {
    const parsed = rawValue === '' ? null : parseFloat(rawValue);
    // Compute variance locally so the UI shows it immediately
    const entry = (record?.entries || []).find((e) => e.ingredientId === ingredientId);
    const variance =
      parsed !== null && entry?.systemExpected != null
        ? Math.round((parsed - entry.systemExpected) * 1000) / 1000
        : null;
    // Optimistic update
    updateEntryLocal(ingredientId, { closingStock: parsed, variance });
    setSaveError('');
    setSaving(true);
    try {
      const { data } = await axios.patch(
        `/restaurants/${restaurantId}/inventory/daily-stock/${date}`,
        { entries: [{ ingredientId, closingStock: parsed }] }
      );
      // Server may return updated variance
      if (data?.entries) {
        const updated = data.entries.find((e) => e.ingredientId === ingredientId);
        if (updated) {
          updateEntryLocal(ingredientId, updated);
        }
      }
    } catch (err) {
      setSaveError(err?.response?.data?.error || 'Auto-save failed.');
    } finally {
      setSaving(false);
    }
  }

  /* auto-save variance reason on change */
  async function handleReasonChange(ingredientId, value) {
    updateEntryLocal(ingredientId, { varianceReason: value });
    setSaveError('');
    setSaving(true);
    try {
      await axios.patch(
        `/restaurants/${restaurantId}/inventory/daily-stock/${date}`,
        { entries: [{ ingredientId, varianceReason: value }] }
      );
    } catch (err) {
      setSaveError(err?.response?.data?.error || 'Auto-save failed.');
    } finally {
      setSaving(false);
    }
  }

  /* submit */
  async function handleSubmit() {
    setActionLoading(true);
    setActionError('');
    try {
      await axios.post(
        `/restaurants/${restaurantId}/inventory/daily-stock/${date}/submit`
      );
      await fetchRecord();
    } catch (err) {
      setActionError(err?.response?.data?.error || 'Submit failed.');
    } finally {
      setActionLoading(false);
    }
  }

  /* reopen */
  async function handleReopen() {
    setActionLoading(true);
    setActionError('');
    try {
      await axios.post(
        `/restaurants/${restaurantId}/inventory/daily-stock/${date}/reopen`
      );
      await fetchRecord();
    } catch (err) {
      setActionError(err?.response?.data?.error || 'Reopen failed.');
    } finally {
      setActionLoading(false);
    }
  }

  /* ── render ── */
  return (
    <div className="space-y-4">
      {alerts.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-700">Inventory Alerts</h3>
          {alerts.slice(0, showAllAlerts ? alerts.length : 5).map((alert) => (
            <AlertCard
              key={alert._id}
              alert={alert}
              isOwner={isOwner}
              onAction={handleAlertAction}
              actionLoading={alertActionLoading}
            />
          ))}
          {alerts.length > 5 && !showAllAlerts && (
            <button
              type="button"
              onClick={() => setShowAllAlerts(true)}
              className="text-xs font-medium text-primary-600 hover:underline"
            >
              Show all ({alerts.length})
            </button>
          )}
        </div>
      )}

      {/* ── Toolbar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Date picker */}
        <div className="flex items-center gap-2">
          <label htmlFor="ds-date-picker" className="text-sm font-medium text-gray-700 shrink-0">
            Date
          </label>
          <input
            id="ds-date-picker"
            type="date"
            value={date}
            max={todayISO()}
            onChange={(e) => setDate(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          {date !== todayISO() && (
            <button
              type="button"
              onClick={() => setDate(todayISO())}
              className="text-xs text-primary-600 hover:underline"
            >
              Today
            </button>
          )}
        </div>

        {/* Status badge + actions */}
        <div className="flex items-center gap-3">
          {record && (
            <Badge variant={submitted ? 'success' : 'warning'}>
              {submitted ? 'Submitted' : 'Draft'}
            </Badge>
          )}
          {saving && (
            <span className="text-xs text-gray-400 animate-pulse">Saving…</span>
          )}
          {record && !submitted && (
            <Button
              variant="primary"
              size="sm"
              disabled={!canSubmit || actionLoading}
              loading={actionLoading}
              onClick={handleSubmit}
            >
              Submit
            </Button>
          )}
          {record && submitted && isOwner && (
            <Button
              variant="secondary"
              size="sm"
              disabled={actionLoading}
              loading={actionLoading}
              onClick={handleReopen}
            >
              Reopen
            </Button>
          )}
        </div>
      </div>

      {/* ── Submitted summary banner ── */}
      {record && submitted && (
        <Alert variant="success">
          Stock register for <strong>{fmtDate(date)}</strong> has been submitted and locked.
          {isOwner && ' You can reopen it if corrections are needed.'}
        </Alert>
      )}

      {/* ── Validation hint ── */}
      {record && !submitted && !canSubmit && (record.entries || []).length > 0 && (
        <Alert variant="warning">
          {!allClosingFilled
            ? 'Fill in all closing stock values before submitting.'
            : 'All non-zero variances require a reason before submitting.'}
        </Alert>
      )}

      {/* ── Errors ── */}
      {error && <Alert variant="error">{error}</Alert>}
      {saveError && <Alert variant="error">{saveError}</Alert>}
      {actionError && <Alert variant="error">{actionError}</Alert>}

      {/* ── Loading skeleton ── */}
      {loading && (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-10 animate-pulse rounded-lg bg-gray-100" />
          ))}
        </div>
      )}

      {/* ── Empty state ── */}
      {!loading && !error && record && (record.entries || []).length === 0 && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-200 bg-gray-50 py-16 text-center">
          <svg
            className="mx-auto mb-3 h-10 w-10 text-gray-300"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={1.5}
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"
            />
          </svg>
          <p className="text-sm font-medium text-gray-500">No ingredients yet…</p>
          <p className="mt-1 text-xs text-gray-400">
            Add ingredients in the Ingredients tab to start tracking stock.
          </p>
        </div>
      )}

      {/* ── No record state ── */}
      {!loading && !error && !record && (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-200 bg-gray-50 py-16 text-center">
          <p className="text-sm font-medium text-gray-500">No stock register found for this date.</p>
        </div>
      )}

      {/* ── Category sections ── */}
      {!loading && record && grouped.length > 0 && (
        <div>
          {grouped.map((group) => (
            <CategorySection
              key={group.name}
              category={group.name}
              entries={group.entries}
              brainMap={brainMap}
              showBrain={showBrain}
              submitted={submitted}
              onClosingBlur={handleClosingBlur}
              onReasonChange={handleReasonChange}
              saving={saving}
            />
          ))}
        </div>
      )}
    </div>
  );
}
