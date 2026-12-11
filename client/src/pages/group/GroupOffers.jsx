import { useState, useEffect, useCallback } from 'react';
import { getGroupOffers, createGroupOffer, toggleGroupOffers, getGroupOfferItems, previewGroupOfferMatch } from '../../api/group.js';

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

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 6 8 15l-4-4" />
    </svg>
  );
}

function WarnIcon() {
  return (
    <svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="10" cy="10" r="7" /><path d="M10 6v5M10 14v.01" />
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

/** "16:30" → 990. Empty or malformed → null, so a blank input sends nothing. */
function hhmmToMinutes(hhmm) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** 990 → "16:30". */
function minutesToHhmm(mins) {
  if (mins == null) return '';
  return `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;
}

const WEEKDAYS = [
  { value: 1, label: 'Mon' }, { value: 2, label: 'Tue' }, { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' }, { value: 5, label: 'Fri' }, { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

const OFFER_TYPES = [
  { key: 'percentage', label: 'Percentage off' },
  { key: 'fixed', label: 'Fixed amount off' },
  { key: 'combo', label: 'Combo' },
  { key: 'price_override', label: 'Price change (happy hour)' },
];

function CreateOfferPanel({ branches, onCreated }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState('percentage');
  const [value, setValue] = useState('');
  const [code, setCode] = useState('');
  const [startAt, setStartAt] = useState(todayPlus(0));
  const [endAt, setEndAt] = useState(todayPlus(7));
  const [minOrderAmount, setMinOrderAmount] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [windowStart, setWindowStart] = useState('');
  const [windowEnd, setWindowEnd] = useState('');
  const [days, setDays] = useState([]);
  const [selected, setSelected] = useState([]);
  const [sourceRid, setSourceRid] = useState('');
  const [sourceItems, setSourceItems] = useState([]);
  const [itemsError, setItemsError] = useState('');
  const [scopeToDishes, setScopeToDishes] = useState(false);
  const [picked, setPicked] = useState([]);   // [{ name, qty, newPrice }]
  const [comboPrice, setComboPrice] = useState('');
  const [match, setMatch] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  const toggleBranch = (rid) => {
    setSelected((prev) => (prev.includes(rid) ? prev.filter((id) => id !== rid) : [...prev, rid]));
  };

  const isCombo = type === 'combo';
  const isOverride = type === 'price_override';
  const needsDishes = isCombo || isOverride || scopeToDishes;

  // A dish-based type needs a branch to pick dishes from. Default to the first
  // selected branch, falling back to the first in the chain so the picker is
  // never empty just because no branch has been ticked yet.
  useEffect(() => {
    if (!needsDishes) return undefined;
    const rid = sourceRid || selected[0] || branches[0]?.restaurantId;
    if (!rid) return undefined;
    if (rid !== sourceRid) { setSourceRid(rid); return undefined; }
    let cancelled = false;
    setItemsError('');
    getGroupOfferItems(rid)
      .then((d) => { if (!cancelled) setSourceItems(d.items || []); })
      .catch((e) => { if (!cancelled) setItemsError(e?.response?.data?.error || 'Could not load that branch menu.'); });
    return () => { cancelled = true; };
  }, [needsDishes, sourceRid, selected, branches]);

  // Live feedback, not a confirmation gate: the owner is never made to click
  // through a second screen. It exists because name matching is only safe to
  // use when you can see what it resolved to before publishing.
  useEffect(() => {
    const names = picked.map((p) => p.name);
    if (!names.length || !selected.length) { setMatch(null); return undefined; }
    let cancelled = false;
    previewGroupOfferMatch(names, selected)
      .then((d) => { if (!cancelled) setMatch(d.branches || []); })
      .catch(() => { if (!cancelled) setMatch(null); });
    return () => { cancelled = true; };
  }, [picked, selected]);

  const addDish = (item) => {
    setPicked((prev) => (prev.some((p) => p.name === item.name)
      ? prev
      : [...prev, { name: item.name, qty: 1, newPrice: '' }]));
  };
  const removeDish = (name) => setPicked((prev) => prev.filter((p) => p.name !== name));
  const patchDish = (name, patch) =>
    setPicked((prev) => prev.map((p) => (p.name === name ? { ...p, ...patch } : p)));

  const submit = async (e) => {
    e.preventDefault();
    setError(''); setResult(null);
    if (!label.trim()) { setError('Label is required'); return; }
    // Combo and price-override carry no top-level `value` — a combo's saving is
    // derived per branch, and an override's prices are per dish.
    if (!isCombo && !isOverride && (!value || Number.isNaN(Number(value)))) {
      setError('Value must be a number'); return;
    }
    if (isCombo && (!comboPrice || Number(comboPrice) <= 0)) { setError('Combo price is required'); return; }
    if (needsDishes && picked.length === 0) { setError('Pick at least one dish'); return; }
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
        minOrderAmount: minOrderAmount === '' ? undefined : Number(minOrderAmount),
        maxUses: maxUses === '' ? undefined : Number(maxUses),
        // Both ends or neither — a half-open window is not a window, and the
        // model would store a start with no end that nothing knows how to read.
        dailyWindow: hhmmToMinutes(windowStart) != null && hhmmToMinutes(windowEnd) != null
          ? { start: hhmmToMinutes(windowStart), end: hhmmToMinutes(windowEnd) }
          : undefined,
        days: days.length ? [...days].sort((a, b) => a - b) : undefined,
        // NAMES only. An id means nothing outside the branch it came from —
        // sending one is the bug the server's resolver exists to make
        // impossible, so the form must not even offer it the chance.
        itemNames: type !== 'combo' && type !== 'price_override' && scopeToDishes
          ? picked.map((p) => p.name) : undefined,
        comboItems: type === 'combo'
          ? picked.map((p) => ({ name: p.name, qty: Number(p.qty) || 1 })) : undefined,
        comboPrice: type === 'combo' ? Number(comboPrice) : undefined,
        priceOverrides: type === 'price_override'
          ? picked.map((p) => ({ name: p.name, newPrice: Number(p.newPrice) })) : undefined,
        restaurantIds: selected,
      });
      setResult(res);
      setLabel(''); setValue(''); setCode(''); setSelected([]);
      setMinOrderAmount(''); setMaxUses(''); setWindowStart(''); setWindowEnd(''); setDays([]);
      setPicked([]); setComboPrice(''); setScopeToDishes(false); setMatch(null);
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

        {!isCombo && !isOverride && (
          <label className="text-sm">
            <span className="mb-1 block text-gray-600">Value</span>
            <input type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder={type === 'percentage' ? '10' : '100'}
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
          </label>
        )}

        {isCombo && (
          <label className="text-sm">
            <span className="mb-1 block text-gray-600">Combo price</span>
            <input type="number" min="1" value={comboPrice} onChange={(e) => setComboPrice(e.target.value)} placeholder="e.g. 99"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
          </label>
        )}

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

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Minimum order (optional)</span>
          <input type="number" min="0" value={minOrderAmount} onChange={(e) => setMinOrderAmount(e.target.value)} placeholder="e.g. 500"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Max uses (optional)</span>
          <input type="number" min="0" value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="e.g. 100"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Active from (optional)</span>
          <input type="time" value={windowStart} onChange={(e) => setWindowStart(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>

        <label className="text-sm">
          <span className="mb-1 block text-gray-600">Active until (optional)</span>
          <input type="time" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100" />
        </label>
      </div>

      <div>
        <div className="mb-1.5 text-sm font-medium text-gray-700">Days (optional — leave empty for every day)</div>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((d) => {
            const on = days.includes(d.value);
            return (
              <button
                key={d.value}
                type="button"
                onClick={() => setDays((prev) => (on ? prev.filter((x) => x !== d.value) : [...prev, d.value]))}
                aria-pressed={on}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                  on ? 'border-primary-400 bg-primary-50 text-primary-700' : 'border-gray-300 bg-white text-gray-600'
                }`}
              >
                {d.label}
              </button>
            );
          })}
        </div>
      </div>

      {!isCombo && !isOverride && (
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={scopeToDishes}
            onChange={(e) => { setScopeToDishes(e.target.checked); if (!e.target.checked) setPicked([]); }}
            className="rounded border-gray-300" />
          Limit to certain dishes
        </label>
      )}

      {needsDishes && (
        <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50 p-3">
          <label className="text-sm">
            <span className="mb-1 block text-gray-600">Pick dishes from</span>
            <select value={sourceRid} onChange={(e) => { setSourceRid(e.target.value); setPicked([]); }}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-2 focus:ring-primary-100">
              {branches.map((b) => <option key={b.restaurantId} value={b.restaurantId}>{b.name}</option>)}
            </select>
          </label>

          {/* Only the NAMES of these dishes are sent. Every other branch looks
              the name up in its own menu — an id from here would mean nothing
              there, or worse, mean a different dish. */}
          <p className="text-xs text-gray-500">
            Other branches are matched by dish name.
          </p>

          {itemsError && <div className="text-xs text-red-600">{itemsError}</div>}

          <div className="max-h-44 space-y-1 overflow-y-auto">
            {sourceItems.map((it) => (
              <div key={it.id} className="flex items-center justify-between gap-2 rounded-md bg-white px-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate text-gray-800">{it.name}</span>
                <span className="text-xs text-gray-400">₹{it.price}</span>
                <button type="button" aria-label={`Add ${it.name}`} onClick={() => addDish(it)}
                  className="rounded-md border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50">
                  Add
                </button>
              </div>
            ))}
            {sourceItems.length === 0 && !itemsError && (
              <div className="py-2 text-center text-xs text-gray-400">No dishes in that branch.</div>
            )}
          </div>

          {picked.length > 0 && (
            <div className="space-y-1.5 border-t border-gray-200 pt-2">
              {picked.map((p) => (
                <div key={p.name} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-gray-800">{p.name}</span>
                  {isCombo && (
                    <label className="flex items-center gap-1 text-xs text-gray-500">
                      <span className="sr-only">{`Quantity for ${p.name}`}</span>
                      Qty
                      <input type="number" min="1" value={p.qty} aria-label={`Quantity for ${p.name}`}
                        onChange={(e) => patchDish(p.name, { qty: e.target.value })}
                        className="w-16 rounded-md border border-gray-300 px-2 py-1 text-sm" />
                    </label>
                  )}
                  {isOverride && (
                    <input type="number" min="0" value={p.newPrice} aria-label={`New price for ${p.name}`}
                      placeholder="new ₹" onChange={(e) => patchDish(p.name, { newPrice: e.target.value })}
                      className="w-24 rounded-md border border-gray-300 px-2 py-1 text-sm" />
                  )}
                  <button type="button" aria-label={`Remove ${p.name}`} onClick={() => removeDish(p.name)}
                    className="text-xs font-medium text-red-600 hover:underline">Remove</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {needsDishes && match && match.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-gray-200 bg-white p-3">
          <div className="text-sm font-medium text-gray-700">What each branch will get</div>
          {match.map((b) => {
            const short = b.missing.length > 0 || b.ambiguous.length > 0;
            // A combo price must be strictly BELOW this branch's own price sum
            // (createOfferForRestaurant enforces it), and branch prices differ —
            // so the same ₹99 can be fine in one branch and refused in another.
            const priceTooHigh = isCombo && comboPrice !== '' && b.matched.length > 0
              && Number(comboPrice) >= b.itemsSubtotal;
            return (
              <div key={b.restaurantId} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="min-w-0 flex-1 truncate text-gray-800">{b.name}</span>
                <span className={`inline-flex items-center gap-1 font-medium ${short ? 'text-amber-700' : 'text-green-700'}`}>
                  {short ? <WarnIcon /> : <CheckIcon />}
                  {`${b.matched.length} of ${picked.length} dishes`}
                </span>
                {b.missing.map((n) => (
                  <span key={n} className="text-gray-500">{`missing \u201C${n}\u201D`}</span>
                ))}
                {b.ambiguous.map((n) => (
                  <span key={n} className="text-gray-500">{`two dishes named \u201C${n}\u201D — rename one`}</span>
                ))}
                {priceTooHigh && (
                  <span className="inline-flex items-center gap-1 font-medium text-red-700">
                    <WarnIcon />{`combo price must be under \u20B9${b.itemsSubtotal} here`}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}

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
  // Neither of these has a `value` the owner set — a combo's saving is derived
  // from branch prices — so the old fallback rendered "combo · undefined".
  if (offer.type === 'combo') {
    const n = (offer.comboItems || []).length;
    return `Combo · ${n} ${n === 1 ? 'dish' : 'dishes'} · ₹${offer.comboPrice}`;
  }
  if (offer.type === 'price_override') {
    const n = (offer.priceOverrides || []).length;
    return `New price on ${n} ${n === 1 ? 'dish' : 'dishes'}`;
  }
  return offer.type;
}

/** "16:00–18:00", or '' when the offer runs all day. */
function offerWindowLabel(offer) {
  const w = offer.dailyWindow;
  if (!w || w.start == null || w.end == null) return '';
  return `${minutesToHhmm(w.start)}–${minutesToHhmm(w.end)}`;
}

function OfferRow({ branch, offer, onToggle, toggling }) {
  const readOnly = branch.access === 'view';
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border border-gray-100 px-3 py-2">
      <div className="min-w-0">
        <div className="truncate text-sm font-medium text-gray-800">{offer.label}</div>
        <div className="text-xs text-gray-500">
          {offerValueLabel(offer)}{offer.code ? ` · ${offer.code}` : ''}
          {offerWindowLabel(offer) ? <span className="ml-1 text-gray-400">{offerWindowLabel(offer)}</span> : null}
        </div>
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
