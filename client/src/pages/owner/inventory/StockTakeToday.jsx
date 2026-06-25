/**
 * StockTakeToday — daily stock-take screen.
 *
 * Submit path: daily-stock register (preserves variance reasons).
 *   GET  /restaurants/:rid/inventory/daily-stock/:date  → load entries
 *   PATCH /restaurants/:rid/inventory/daily-stock/:date → auto-save on blur
 *   POST  /restaurants/:rid/inventory/daily-stock/:date/submit → final submit
 *   POST  /restaurants/:rid/inventory/daily-stock/:date/reopen  → owner reopen
 *
 * Design: orange #ea580c primary, flat style, no emoji, inline SVG icons.
 * ui-ux-pro-max: flat/data-dense, WCAG AA contrast, 44px touch targets,
 *   keyboard Tab/Enter navigation, visible focus rings, sticky footer.
 */

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { hasPlanFeature } from '../../../config/plans.js';
import { getExpectedStock } from '../../../api/brain.js';
import Button from '../../../components/ui/Button.jsx';
import Alert from '../../../components/ui/Alert.jsx';
import Badge from '../../../components/ui/Badge.jsx';

/* ─── constants ──────────────────────────────────────────────────────────── */

const VARIANCE_REASONS = [
  { value: 'wastage', label: 'Wastage' },
  { value: 'theft', label: 'Theft' },
  { value: 'spillage', label: 'Spillage' },
  { value: 'measurement_error', label: 'Measurement Error' },
  { value: 'unrecorded_usage', label: 'Unrecorded Usage' },
  { value: 'received_unlogged', label: 'Received (Unlogged)' },
  { value: 'other', label: 'Other' },
];

/** Remove native number spinners while keeping type="number" for mobile keyboards */
const NO_SPINNER =
  '[appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none [-moz-appearance:textfield]';

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function fmtDate(iso) {
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function calcVariance(closing, expected) {
  if (closing === null || closing === undefined || closing === '' || expected == null) return null;
  const v = Math.round((Number(closing) - Number(expected)) * 1000) / 1000;
  return v;
}

/* ─── icons (inline SVG, no emoji) ──────────────────────────────────────── */

function IconBack() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
    </svg>
  );
}

function IconClipboard() {
  return (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
    </svg>
  );
}

function IconCheckCircle() {
  return (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
    </svg>
  );
}

function IconChevron({ open }) {
  return (
    <svg
      className={`h-4 w-4 shrink-0 text-gray-400 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden
    >
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
    </svg>
  );
}

function IconBrain() {
  return (
    <svg className="h-3.5 w-3.5 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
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
      aria-label="Variance reason"
      className={`w-full rounded-md border px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-orange-500/40 disabled:bg-gray-50 disabled:text-gray-400 ${
        required && !value
          ? 'border-red-300 bg-red-50 text-red-700'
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

/* ─── VarianceChip ───────────────────────────────────────────────────────── */
function VarianceChip({ variance }) {
  if (variance === null || variance === undefined) return null;
  const n = Number(variance);
  if (n === 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
        <IconCheckCircle />
        On track
      </span>
    );
  }
  const sign = n > 0 ? '+' : '';
  if (n < 0) {
    return (
      <span className="inline-flex items-center rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-red-700">
        {sign}{n}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-amber-700">
      +{n}
    </span>
  );
}

/* ─── ItemRow ────────────────────────────────────────────────────────────── */
function ItemRow({
  entry,
  brainData,
  showBrain,
  submitted,
  onBlurCount,
  onReasonChange,
  saving,
  inputRef,
  onKeyDown,
}) {
  const [localCount, setLocalCount] = useState(
    entry.closingStock != null ? String(entry.closingStock) : ''
  );

  useEffect(() => {
    setLocalCount(entry.closingStock != null ? String(entry.closingStock) : '');
  }, [entry.closingStock]);

  const variance = entry.variance;
  const hasVariance = variance !== null && variance !== undefined && Number(variance) !== 0;
  const isCounted = localCount !== '';

  return (
    <div className="border-b border-gray-100 last:border-0">
      {/* Main row */}
      <div className="flex items-center gap-3 px-4 py-3">
        {/* Name + hints */}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-gray-900 truncate">{entry.ingredientName}</p>
          <div className="mt-0.5 flex flex-wrap items-center gap-2">
            {/* System expected hint */}
            {entry.systemExpected != null && (
              <span className="text-xs text-gray-500">
                In stock: {entry.systemExpected} {entry.ingredientUnit}
              </span>
            )}
            {/* Brain expected hint */}
            {showBrain && brainData?.expected_stock_now != null && (
              <span
                className="inline-flex items-center gap-1 text-xs text-violet-500"
                title="AI forecast from 4-week usage pattern"
              >
                <IconBrain />
                AI: {brainData.expected_stock_now}
              </span>
            )}
          </div>
        </div>

        {/* Unit */}
        <span className="shrink-0 text-xs text-gray-400 w-8 text-right">{entry.ingredientUnit}</span>

        {/* Count input / submitted value */}
        <div className="shrink-0 w-24">
          {submitted ? (
            <span className="block text-right text-sm tabular-nums font-semibold text-gray-800">
              {entry.closingStock != null ? entry.closingStock : <span className="text-gray-300">—</span>}
            </span>
          ) : (
            <input
              ref={inputRef}
              type="number"
              step="any"
              min="0"
              value={localCount}
              onChange={(e) => setLocalCount(e.target.value)}
              onBlur={() => {
                if (localCount !== String(entry.closingStock ?? '')) {
                  onBlurCount(entry.ingredientId, localCount);
                }
              }}
              onKeyDown={onKeyDown}
              disabled={saving}
              placeholder="0"
              aria-label={`Count for ${entry.ingredientName}`}
              className={`w-full rounded-lg border-2 px-3 py-2 text-right text-base font-bold tabular-nums text-gray-900 transition focus:outline-none focus:ring-2 focus:ring-orange-500/40 disabled:bg-gray-50 disabled:text-gray-400 ${
                isCounted
                  ? 'border-orange-300 bg-orange-50'
                  : 'border-gray-300 bg-white hover:border-gray-400'
              } ${NO_SPINNER}`}
            />
          )}
        </div>

        {/* Variance chip */}
        <div className="shrink-0 w-20 flex justify-end">
          <VarianceChip variance={variance} />
        </div>
      </div>

      {/* Reason picker row — only when variance exists and not submitted */}
      {hasVariance && (
        <div className="px-4 pb-3">
          {submitted ? (
            <p className="text-xs text-gray-500">
              Reason:{' '}
              <span className="font-medium text-gray-700">
                {VARIANCE_REASONS.find((r) => r.value === entry.varianceReason)?.label ||
                  entry.varianceReason || '—'}
              </span>
            </p>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500 shrink-0">Reason:</span>
              <div className="flex-1 max-w-xs">
                <VarianceReasonSelect
                  value={entry.varianceReason}
                  onChange={(val) => onReasonChange(entry.ingredientId, val)}
                  disabled={saving}
                  required={hasVariance && !entry.varianceReason}
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── CategorySection ────────────────────────────────────────────────────── */
function CategorySection({
  category,
  entries,
  brainMap,
  showBrain,
  submitted,
  onBlurCount,
  onReasonChange,
  saving,
  inputRefs,
  onKeyDown,
}) {
  const [open, setOpen] = useState(true);
  const countedInCat = entries.filter((e) => e.closingStock != null).length;

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      {/* Category header */}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between bg-gray-50 px-4 py-3 text-left hover:bg-gray-100 transition-colors focus:outline-none focus:ring-2 focus:ring-inset focus:ring-orange-500/40"
        aria-expanded={open}
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold uppercase tracking-wide text-gray-600">
            {category}
          </span>
          <span className="rounded-full bg-gray-200 px-2 py-0.5 text-[11px] font-medium text-gray-500">
            {entries.length}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {!submitted && (
            <span className="text-xs text-gray-400">
              {countedInCat}/{entries.length} counted
            </span>
          )}
          <IconChevron open={open} />
        </div>
      </button>

      {open && (
        <div className="divide-y divide-gray-50">
          {entries.map((entry, idx) => (
            <ItemRow
              key={entry.ingredientId}
              entry={entry}
              brainData={brainMap?.[entry.ingredientId]}
              showBrain={showBrain}
              submitted={submitted}
              onBlurCount={onBlurCount}
              onReasonChange={onReasonChange}
              saving={saving}
              inputRef={inputRefs?.[entry.ingredientId]}
              onKeyDown={onKeyDown}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/* ─── Main component ─────────────────────────────────────────────────────── */
export default function StockTakeToday() {
  const navigate = useNavigate();
  const { restaurantId } = useParams();
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const isOwner = user?.role === 'owner';

  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [brainMap, setBrainMap] = useState({});

  const [date] = useState(todayISO);

  // Use restaurantId from params, fall back to restaurant context
  const rid = restaurantId || restaurant?._id;

  const brainEligible = hasPlanFeature(restaurant, 'brainExpectedStock');
  const showBrain = brainEligible;

  /* Build a flat ordered list of ingredient IDs for Tab/Enter navigation */
  const inputRefs = useRef({});
  const orderedIds = useRef([]);

  /* ── fetch record ─────────────────────────────────────────────────────── */
  const fetchRecord = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await axios.get(
        `/restaurants/${rid}/inventory/daily-stock/${date}`
      );
      setRecord(data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to load stock register.');
      setRecord(null);
    } finally {
      setLoading(false);
    }
  }, [rid, date]);

  useEffect(() => {
    fetchRecord();
  }, [fetchRecord]);

  /* ── brain expected (today, eligible plans) ───────────────────────────── */
  useEffect(() => {
    if (!showBrain || !rid || !record?.entries?.length) {
      setBrainMap({});
      return;
    }
    let cancelled = false;
    const ids = (record.entries || []).map((e) => e.ingredientId).filter(Boolean);
    getExpectedStock(rid, ids)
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
  }, [rid, showBrain, record?.entries?.length]);

  /* ── group by category ────────────────────────────────────────────────── */
  const grouped = (() => {
    if (!record) return [];
    const catMap = {};
    (record.categories || []).forEach((c) => {
      catMap[c._id] = { name: c.name, sortOrder: c.sortOrder ?? 0, entries: [] };
    });
    const UNCAT = '__uncat__';
    catMap[UNCAT] = { name: 'Uncategorised', sortOrder: 9999, entries: [] };

    (record.entries || []).forEach((e) => {
      const key = e.categoryId && catMap[e.categoryId] ? e.categoryId : UNCAT;
      catMap[key].entries.push(e);
    });

    return Object.values(catMap)
      .filter((g) => g.entries.length > 0)
      .sort((a, b) => a.sortOrder - b.sortOrder);
  })();

  /* Update orderedIds for keyboard nav */
  useEffect(() => {
    orderedIds.current = (record?.entries || []).map((e) => e.ingredientId);
  }, [record?.entries]);

  /* ── validation ───────────────────────────────────────────────────────── */
  const entries = record?.entries || [];
  const submitted = record?.status === 'submitted';

  const countedCount = entries.filter(
    (e) => e.closingStock !== null && e.closingStock !== undefined && e.closingStock !== ''
  ).length;
  const totalCount = entries.length;

  const varianceEntries = entries.filter(
    (e) => e.variance !== null && e.variance !== undefined && Number(e.variance) !== 0
  );
  const varianceCount = varianceEntries.length;
  const allClosingFilled = countedCount === totalCount;
  const allVarianceReasoned = varianceEntries.every((e) => !!e.varianceReason);
  const canSubmit = allClosingFilled && allVarianceReasoned && !submitted;

  /* ── optimistic local update ──────────────────────────────────────────── */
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

  /* ── auto-save count on blur ──────────────────────────────────────────── */
  async function handleBlurCount(ingredientId, rawValue) {
    const parsed = rawValue === '' ? null : parseFloat(rawValue);
    const entry = entries.find((e) => e.ingredientId === ingredientId);
    const variance = calcVariance(parsed, entry?.systemExpected);

    // Optimistic update
    updateEntryLocal(ingredientId, { closingStock: parsed, variance });
    setSaveError('');
    setSaving(true);
    try {
      const { data } = await axios.patch(
        `/restaurants/${rid}/inventory/daily-stock/${date}`,
        { entries: [{ ingredientId, closingStock: parsed }] }
      );
      if (data?.entries) {
        const updated = data.entries.find((e) => e.ingredientId === ingredientId);
        if (updated) updateEntryLocal(ingredientId, updated);
      }
    } catch (err) {
      setSaveError(err?.response?.data?.error || 'Auto-save failed.');
    } finally {
      setSaving(false);
    }
  }

  /* ── auto-save reason on change ───────────────────────────────────────── */
  async function handleReasonChange(ingredientId, value) {
    updateEntryLocal(ingredientId, { varianceReason: value });
    setSaveError('');
    setSaving(true);
    try {
      await axios.patch(
        `/restaurants/${rid}/inventory/daily-stock/${date}`,
        { entries: [{ ingredientId, varianceReason: value }] }
      );
    } catch (err) {
      setSaveError(err?.response?.data?.error || 'Auto-save failed.');
    } finally {
      setSaving(false);
    }
  }

  /* ── submit ───────────────────────────────────────────────────────────── */
  async function handleSubmit() {
    setSubmitting(true);
    setSubmitError('');
    try {
      await axios.post(
        `/restaurants/${rid}/inventory/daily-stock/${date}/submit`
      );
      await fetchRecord();
    } catch (err) {
      setSubmitError(err?.response?.data?.error || 'Submit failed.');
    } finally {
      setSubmitting(false);
    }
  }

  /* ── reopen ───────────────────────────────────────────────────────────── */
  async function handleReopen() {
    setSubmitting(true);
    setSubmitError('');
    try {
      await axios.post(
        `/restaurants/${rid}/inventory/daily-stock/${date}/reopen`
      );
      await fetchRecord();
    } catch (err) {
      setSubmitError(err?.response?.data?.error || 'Reopen failed.');
    } finally {
      setSubmitting(false);
    }
  }

  /* ── Tab/Enter keyboard navigation through count inputs ──────────────── */
  function handleKeyDown(e) {
    if (e.key === 'Enter' || e.key === 'Tab') {
      const ids = orderedIds.current;
      const current = Object.entries(inputRefs.current).find(
        ([, el]) => el === document.activeElement
      );
      if (!current) return;
      const idx = ids.indexOf(current[0]);
      const next = ids[idx + 1];
      if (next && inputRefs.current[next]) {
        e.preventDefault();
        inputRefs.current[next].focus();
      }
    }
  }

  /* Assign refs to input elements */
  function getInputRef(ingredientId) {
    if (!inputRefs.current[ingredientId]) {
      inputRefs.current[ingredientId] = null;
    }
    return (el) => { inputRefs.current[ingredientId] = el; };
  }

  /* ── render ──────────────────────────────────────────────────────────── */
  return (
    <div className="flex min-h-dvh flex-col bg-gray-50">
      {/* ── Top bar ────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-20 border-b border-gray-200 bg-white shadow-sm">
        <div className="w-full px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center justify-between gap-3">
            {/* Back */}
            <button
              type="button"
              onClick={() => navigate('/inventory')}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-sm text-gray-600 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-orange-500/40 transition-colors"
              aria-label="Back to inventory"
            >
              <IconBack />
              <span className="hidden sm:inline">Inventory</span>
            </button>

            {/* Title */}
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-orange-100 text-orange-600">
                <IconClipboard />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-gray-900 truncate">Today's Stock Take</h1>
                <p className="text-xs text-gray-400 truncate">{fmtDate(date)}</p>
              </div>
            </div>

            {/* Status badge */}
            <div className="shrink-0">
              {record && (
                <Badge variant={submitted ? 'success' : 'warning'}>
                  {submitted ? 'Submitted' : 'Draft'}
                </Badge>
              )}
              {saving && (
                <span className="ml-2 text-xs text-gray-400 animate-pulse">Saving…</span>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* ── Body ────────────────────────────────────────────────────────── */}
      <main className="w-full flex-1 px-4 py-4 pb-28 sm:px-6 lg:px-8">
        {/* Errors */}
        {error && <Alert variant="error" className="mb-4">{error}</Alert>}
        {saveError && <Alert variant="error" className="mb-4">{saveError}</Alert>}
        {submitError && <Alert variant="error" className="mb-4">{submitError}</Alert>}

        {/* Submitted banner */}
        {submitted && (
          <Alert variant="success" className="mb-4">
            Stock take for <strong>{fmtDate(date)}</strong> has been submitted and locked.
            {isOwner && ' You can reopen it if corrections are needed.'}
          </Alert>
        )}

        {/* Validation hint */}
        {record && !submitted && !canSubmit && totalCount > 0 && (
          <Alert variant="warning" className="mb-4">
            {!allClosingFilled
              ? `Fill in all ${totalCount - countedCount} remaining counts before submitting.`
              : 'All variances need a reason before submitting.'}
          </Alert>
        )}

        {/* Loading skeleton */}
        {loading && (
          <div className="space-y-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-16 animate-pulse rounded-xl bg-gray-200" />
            ))}
          </div>
        )}

        {/* Empty state */}
        {!loading && !error && record && totalCount === 0 && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-200 bg-white py-20 text-center">
            <IconClipboard />
            <p className="mt-3 text-sm font-medium text-gray-500">No ingredients yet</p>
            <p className="mt-1 text-xs text-gray-400">
              Add ingredients in the Ingredients tab to start tracking stock.
            </p>
          </div>
        )}

        {/* No record */}
        {!loading && !error && !record && (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-200 bg-white py-20 text-center">
            <p className="text-sm text-gray-500">No stock register found for today.</p>
          </div>
        )}

        {/* Category sections */}
        {!loading && record && grouped.length > 0 && (
          <div className="space-y-3">
            {grouped.map((group) => (
              <CategorySection
                key={group.name}
                category={group.name}
                entries={group.entries}
                brainMap={brainMap}
                showBrain={showBrain}
                submitted={submitted}
                onBlurCount={handleBlurCount}
                onReasonChange={handleReasonChange}
                saving={saving}
                inputRefs={
                  Object.fromEntries(
                    group.entries.map((e) => [e.ingredientId, getInputRef(e.ingredientId)])
                  )
                }
                onKeyDown={handleKeyDown}
              />
            ))}
          </div>
        )}
      </main>

      {/* ── Sticky footer ───────────────────────────────────────────────── */}
      {record && totalCount > 0 && (
        <footer className="fixed inset-x-0 bottom-0 z-30 border-t border-gray-200 bg-white px-4 py-3 shadow-[0_-2px_8px_rgba(0,0,0,0.06)] sm:px-6 lg:px-8 md:left-[var(--rb-content-left)]">
          <div className="flex w-full items-center justify-between gap-3">
            {/* Progress summary */}
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900">
                {countedCount} of {totalCount} counted
                {varianceCount > 0 && (
                  <span className="ml-2 text-xs font-normal text-amber-600">
                    · {varianceCount} variance{varianceCount !== 1 ? 's' : ''}
                  </span>
                )}
              </p>
              {!submitted && (
                <div className="mt-1 h-1.5 w-full max-w-[120px] overflow-hidden rounded-full bg-gray-200">
                  <div
                    className="h-full rounded-full bg-orange-500 transition-all duration-300"
                    style={{ width: `${totalCount > 0 ? (countedCount / totalCount) * 100 : 0}%` }}
                  />
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex shrink-0 items-center gap-2">
              {!submitted && (
                <Button
                  variant="primary"
                  disabled={!canSubmit || submitting}
                  loading={submitting}
                  onClick={handleSubmit}
                  className="bg-orange-600 hover:bg-orange-700 focus:ring-orange-500"
                >
                  Submit stock take
                </Button>
              )}
              {submitted && isOwner && (
                <Button
                  variant="secondary"
                  disabled={submitting}
                  loading={submitting}
                  onClick={handleReopen}
                >
                  Reopen
                </Button>
              )}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
}
