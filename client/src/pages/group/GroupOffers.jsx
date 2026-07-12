import { useState, useEffect, useCallback } from 'react';
import { getGroupOffers, createGroupOffer, toggleGroupOffers } from '../../api/group.js';

function TagIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 3H4v7l8 8 7-7-8-8z" /><circle cx="7" cy="7" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function StoreIcon() {
  return (
    <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8l1-4h12l1 4" /><path d="M3 8h14v8H3z" /><path d="M8 16v-4h4v4" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="9" width="12" height="7" rx="1.5" /><path d="M6.5 9V6.5a3.5 3.5 0 017 0V9" />
    </svg>
  );
}

function pad2(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function todayPlus(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return ymd(d);
}

const OFFER_TYPES = [
  { key: 'percentage', label: 'Percentage off' },
  { key: 'fixed', label: 'Fixed amount off' },
];

function CreateOfferPanel({ branches, onCreated }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState('percentage');
  const [value, setValue] = useState('');
  const [code, setCode] = useState('');
  const [startAt, setStartAt] = useState(todayPlus(0));
  const [endAt, setEndAt] = useState(todayPlus(7));
  const [selected, setSelected] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const toggleBranch = (rid) => {
    setSelected((prev) => (prev.includes(rid) ? prev.filter((id) => id !== rid) : [...prev, rid]));
  };

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setResult(null);
    if (!label.trim()) { setError('Label is required'); return; }
    if (!value || Number.isNaN(Number(value))) { setError('Value must be a number'); return; }
    if (selected.length === 0) { setError('Select at least one branch'); return; }
    setSubmitting(true);
    try {
      const res = await createGroupOffer({
        label: label.trim(),
        type,
        value: Number(value),
        code: code.trim() || undefined,
        startAt,
        endAt,
        restaurantIds: selected,
      });
      setResult(res);
      setLabel(''); setValue(''); setCode(''); setSelected([]);
      onCreated?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to create offer');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex items-center gap-2 text-sm font-semibold text-gray-800">
        <TagIcon />Create offer
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Label</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Weekend 10% off"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Type</span>
          <select value={type} onChange={(e) => setType(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100">
            {OFFER_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
          </select>
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Value</span>
          <input type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder={type === 'percentage' ? '10' : '100'}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Code (optional)</span>
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="e.g. WEEKEND10"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Start</span>
          <input type="date" value={startAt} onChange={(e) => setStartAt(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">End</span>
          <input type="date" value={endAt} onChange={(e) => setEndAt(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>
      </div>

      <p className="text-xs text-gray-400">Item & combo offers are set inside a branch.</p>

      <div>
        <div className="mb-1.5 text-sm font-medium text-gray-700">Branches</div>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {branches.map((b) => {
            const isView = b.access === 'view';
            const checked = selected.includes(b.restaurantId);
            return (
              <label key={b.restaurantId}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${isView ? 'cursor-not-allowed border-gray-100 bg-gray-50 text-gray-400' : 'cursor-pointer border-gray-200 text-gray-700 hover:bg-gray-50'}`}>
                <input type="checkbox" disabled={isView} checked={checked}
                  onChange={() => toggleBranch(b.restaurantId)}
                  className="rounded border-gray-300" />
                <span className="flex-1">{b.name}</span>
                {isView && (
                  <span className="inline-flex items-center gap-1 text-xs text-gray-400">
                    <LockIcon />view-only
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </div>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {result && (
        <div className="rounded-lg border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-700">
          Created in {result.created?.length ?? 0}
          {result.skipped?.length ? `, skipped ${result.skipped.length} (view-only / not a member)` : ''}
          {result.failed?.length ? `, failed ${result.failed.length}` : ''}.
        </div>
      )}

      <button type="submit" disabled={submitting}
        className="inline-flex items-center gap-1.5 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-primary-700 disabled:opacity-50">
        {submitting ? 'Creating…' : 'Create offer'}
      </button>
    </form>
  );
}

function offerValueLabel(offer) {
  if (offer.type === 'percentage') return `Percentage · ${offer.value}%`;
  if (offer.type === 'fixed') return `Fixed · ₹${offer.value}`;
  return `${offer.type} · ${offer.value}`;
}

function OfferRow({ branch, offer, onToggle, toggling }) {
  const readOnly = branch.access === 'view';
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-100 px-3 py-2">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-gray-800">{offer.label}</div>
        <div className="text-xs text-gray-500">{offerValueLabel(offer)}{offer.code ? ` · ${offer.code}` : ''}</div>
      </div>
      {readOnly ? (
        <span className="inline-flex items-center gap-1 text-xs text-gray-400">
          <LockIcon />view-only
        </span>
      ) : (
        <button type="button" disabled={toggling}
          onClick={() => onToggle(branch.restaurantId, offer)}
          className={`rounded-full px-3 py-1 text-xs font-medium transition disabled:opacity-50 ${offer.isActive ? 'bg-green-100 text-green-700 hover:bg-green-200' : 'bg-gray-100 text-gray-500 hover:bg-gray-200'}`}>
          {offer.isActive ? 'Active' : 'Inactive'}
        </button>
      )}
    </div>
  );
}

function BranchOffers({ branch, onToggle, togglingKey }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-gray-800">
        <StoreIcon />
        {`${branch.name} (${(branch.offers || []).length} offer${(branch.offers || []).length === 1 ? '' : 's'})`}
        {branch.access === 'view' && (
          <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-normal text-gray-400">
            <LockIcon />view-only
          </span>
        )}
      </div>
      {(branch.offers || []).length === 0 ? (
        <div className="py-3 text-center text-xs text-gray-400">No offers yet.</div>
      ) : (
        <div className="space-y-1.5">
          {branch.offers.map((offer) => (
            <OfferRow key={offer.id} branch={branch} offer={offer} onToggle={onToggle}
              toggling={togglingKey === `${branch.restaurantId}:${offer.id}`} />
          ))}
        </div>
      )}
    </div>
  );
}

export default function GroupOffers() {
  const [branches, setBranches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [togglingKey, setTogglingKey] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await getGroupOffers();
      setBranches(res?.branches || []);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load offers');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleToggle = async (restaurantId, offer) => {
    setTogglingKey(`${restaurantId}:${offer.id}`);
    try {
      await toggleGroupOffers({ pairs: [{ restaurantId, offerId: offer.id }], isActive: !offer.isActive });
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to update offer');
    } finally {
      setTogglingKey(null);
    }
  };

  return (
    <div className="space-y-5 px-4 pb-8">
      {loading && branches.length === 0 ? (
        <div className="py-10 text-center text-gray-400">Loading…</div>
      ) : (
        <>
          <CreateOfferPanel branches={branches} onCreated={load} />

          {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

          <div>
            <div className="mb-2 text-sm font-medium text-gray-700">Live offers by branch</div>
            {branches.length === 0 ? (
              <div className="py-6 text-center text-gray-400">No branches found.</div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {branches.map((b) => (
                  <BranchOffers key={b.restaurantId} branch={b} onToggle={handleToggle} togglingKey={togglingKey} />
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
