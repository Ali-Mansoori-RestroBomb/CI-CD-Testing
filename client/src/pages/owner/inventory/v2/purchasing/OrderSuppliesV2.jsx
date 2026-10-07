import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useRestaurant } from '../../../../../context/RestaurantContext.jsx';
import axiosInstance from '../../../../../api/axiosInstance.js';
import { listSuggestions, listOrders, createOrder } from '../../../../../api/purchasingV2.js';
import { listSuppliersV2, createSupplierV2, updateSupplierV2, deleteSupplierV2, suppliersSummary } from '../../../../../api/suppliersV2.js';
import { toStockQty } from './packMath.js';
import { fmt } from '../format.js';
import SheetShell from '../SheetShell.jsx';
import PoSheet from './PoSheet.jsx';
import SupplierLedgerSheet from './SupplierLedgerSheet.jsx';
import RecordPaymentSheet from './RecordPaymentSheet.jsx';
import { money } from './money.js';
import NewOrderSheet from './NewOrderSheet.jsx';

const TABS = [
  ['toOrder', 'To order'],
  ['orders', 'Purchase orders'],
  ['suppliers', 'Suppliers'],
];

const STATUS_LABEL = {
  draft: 'Draft', sent: 'Sent', partial: 'Partially received', received: 'Received', cancelled: 'Cancelled',
};

/**
 * One supplier's card on the To-order tab.
 *
 * `buildSuggestions` (server) already grouped and pre-computed a suggested
 * pack count per line — this card only lets the operator adjust it before
 * committing. Quantities are edited in PACKS when the ingredient has a
 * `packSize`; `toStockQty` is the only place that ever turns that back into
 * the stock-unit number the server stores. `unitCost` and the original
 * suggested `qty` are never touched here — they pass straight through to
 * `createOrder` untouched (the suggestion already carries them in stock
 * units), so a draft always records what the engine actually proposed,
 * even if the operator edited the quantity.
 */
function SuggestionGroupCard({ group, rid, onDrafted }) {
  const [qty, setQty] = useState(() => Object.fromEntries(group.lines.map((l) => [
    l.ingredientId, String(l.packSize && l.packs != null ? l.packs : l.qty),
  ])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function makeDraft() {
    setBusy(true);
    setError('');
    try {
      const lines = group.lines.map((l) => ({
        ingredientId: l.ingredientId,
        orderedQty: l.packSize ? toStockQty(qty[l.ingredientId], l.packSize) : (Number(qty[l.ingredientId]) || 0),
        unitCost: l.unitCost,
        suggestedQty: l.qty,
      }));
      const { data } = await createOrder(rid, { supplierId: group.supplierId, source: 'suggested', lines });
      onDrafted?.(data);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not create this draft');
    } finally {
      setBusy(false);
    }
  }

  return (
    <li className="rounded-xl border border-slate-200 bg-white p-3">
      <p className="text-sm font-semibold text-slate-900">{group.supplierName || 'No supplier set'}</p>

      {!group.supplierId && (
        <>
          <p className="mt-1 text-xs text-amber-800">Set a supplier on these items to order them.</p>
          <Link to="/inventory/stock" className="text-xs font-medium text-amber-900 underline">
            See all stock
          </Link>
        </>
      )}

      <ul className="mt-2 space-y-2">
        {group.lines.map((l) => (
          <li key={l.ingredientId} className="flex items-center justify-between gap-2">
            <span className="min-w-0">
              <span className="block truncate text-sm text-slate-900">{l.name}</span>
              <span className="block text-xs text-slate-500">
                {fmt(l.stock)} {l.unit} · par {fmt(l.par)}
              </span>
            </span>
            {group.supplierId ? (
              <label className="flex shrink-0 items-center gap-1">
                <span className="sr-only">Quantity for {l.name}</span>
                <input
                  type="number" inputMode="decimal" step="any"
                  value={qty[l.ingredientId] ?? ''}
                  onChange={(e) => setQty((q) => ({ ...q, [l.ingredientId]: e.target.value }))}
                  className="min-h-[44px] w-20 rounded-lg border border-slate-200 px-2 text-right text-sm"
                />
                <span className="text-xs text-slate-500">{l.packSize ? (l.purchaseUnit || 'pack') : l.unit}</span>
              </label>
            ) : (
              // Minor (c): nothing can be drafted for this group (no supplier to
              // send to), so the quantity is shown, not offered as an editable field.
              <span className="shrink-0 text-xs text-slate-600">
                {l.packSize && l.packs != null
                  ? `${fmt(l.packs)} ${l.purchaseUnit || 'pack'}`
                  : `${fmt(l.qty)} ${l.unit}`}
              </span>
            )}
          </li>
        ))}
      </ul>

      {error && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-2 py-1 text-xs text-red-700">{error}</p>}

      {group.supplierId && (
        <button type="button" onClick={makeDraft} disabled={busy}
                className="mt-3 min-h-[44px] w-full rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40">
          {busy ? 'Making draft…' : 'Make draft'}
        </button>
      )}
    </li>
  );
}

function ToOrderTab({ rid, onDrafted }) {
  const [groups, setGroups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await listSuggestions(rid);
      setGroups(data.groups || []);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load what needs ordering');
    } finally {
      setLoading(false);
    }
  }, [rid]);

  useEffect(() => { load(); }, [load]);

  const handleDrafted = useCallback((po) => {
    load();
    onDrafted?.(po);
  }, [load, onDrafted]);

  return (
    <div>
      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-3 text-sm text-slate-500">Loading…</p>}
      {!loading && !error && groups.length === 0 && (
        <p className="mt-6 text-sm text-slate-500">Nothing needs ordering right now.</p>
      )}
      <ul className="mt-3 space-y-3">
        {groups.map((g) => (
          <SuggestionGroupCard key={g.supplierId || 'none'} group={g} rid={rid} onDrafted={handleDrafted} />
        ))}
      </ul>
    </div>
  );
}

function OrdersTab({ rid, onOpen }) {
  const [orders, setOrders] = useState([]);
  const [showPast, setShowPast] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);

  const load = useCallback(async (past) => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      // Open first (spec): the default view is what still needs attention.
      // "Past" widens the same query to every status, not just closed ones.
      const { data } = await listOrders(rid, past ? undefined : 'open');
      setOrders(data.orders || []);
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load orders');
    } finally {
      setLoading(false);
    }
  }, [rid]);

  useEffect(() => { load(showPast); }, [load, showPast]);

  return (
    <div>
      <div className="mt-3 flex items-center justify-between">
        <label className="flex items-center gap-2 text-xs text-slate-600">
          <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} className="h-4 w-4" />
          Past
        </label>
        <button type="button" onClick={() => setCreating(true)}
                className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700">
          New order
        </button>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-3 text-sm text-slate-500">Loading…</p>}
      {!loading && !error && orders.length === 0 && <p className="mt-6 text-sm text-slate-500">No orders yet.</p>}

      <ul className="mt-3 space-y-2">
        {orders.map((o) => (
          <li key={o._id}>
            <button
              type="button"
              onClick={() => onOpen(o)}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2 text-left"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium text-slate-900">{o.poNumber}</span>
                <span className="text-xs text-slate-500">{STATUS_LABEL[o.status] || o.status}</span>
              </span>
              {typeof o.totalAmount === 'number' && (
                <span className="shrink-0 text-xs tabular-nums text-slate-500">₹{fmt(o.totalAmount)}</span>
              )}
            </button>
          </li>
        ))}
      </ul>

      {creating && (
        <NewOrderSheet
          rid={rid}
          onClose={() => setCreating(false)}
          onCreated={(po) => { setCreating(false); load(showPast); onOpen(po); }}
        />
      )}
    </div>
  );
}

function SupplierRow({ s, onEdit, summary, onLedger }) {
  return (
    <li className="flex gap-2">
      <button
        type="button"
        onClick={() => onEdit(s)}
        className="flex min-h-[56px] min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-2 text-left"
      >
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-slate-900">{s.name}</span>
          <span className="block text-xs text-slate-500">
            {s.phone || 'No phone'}{s.email ? ` · ${s.email}` : ''}
          </span>
        </span>
        {summary ? (
          <span className="shrink-0 text-right text-xs">
            <span className="block font-medium text-slate-900">{summary.balance >= 0 ? `Owe ${money(summary.balance)}` : `Advance ${money(-summary.balance)}`}</span>
            {summary.overdue > 0 && <span className="block text-red-700">{money(summary.overdue)} overdue</span>}
            {summary.purchases > 0 && <span className="block text-slate-500">Bought {money(summary.purchases)} this month</span>}
          </span>
        ) : (
          <span className="shrink-0 text-xs text-slate-500">{s.leadTimeDays ?? 1}d lead</span>
        )}
      </button>
      {onLedger && (
        <button type="button" onClick={() => onLedger(s)} aria-label={`Ledger for ${s.name}`}
                className="min-h-[56px] shrink-0 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700">Ledger</button>
      )}
    </li>
  );
}

/** Lead time as typed: blank (or not a number) means the default 1 day; 0 is a real same-day supplier. */
function leadTimeOf(value) {
  const raw = String(value ?? '').trim();
  const n = Number(raw);
  return raw === '' || !Number.isFinite(n) || n < 0 ? 1 : n;
}

/**
 * Add/edit a supplier through the legacy endpoints (D8) — purchasing v2 has
 * no supplier CRUD of its own, and the ingredient ↔ supplier link is set on
 * the ingredient (Task 13), not from a picker here.
 */
const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

export function SupplierSheet({ rid, supplier, onClose, onSaved }) {
  const editing = !!supplier?._id;
  const [form, setForm] = useState({
    name: supplier?.name || '',
    phone: supplier?.phone || '',
    email: supplier?.email || '',
    leadTimeDays: supplier?.leadTimeDays ?? 1,
    gstin: supplier?.gstin || '',
    address: supplier?.address || '',
    openingBalance: supplier?.openingBalance ?? '',
    paymentTermsDays: supplier?.paymentTermsDays ?? '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const gstinNorm = form.gstin.trim().toUpperCase();
  const gstinOk = GSTIN_RE.test(gstinNorm);

  async function save() {
    setError('');
    if (gstinNorm && !gstinOk) { setError('That GSTIN is not valid'); return; }
    setBusy(true);
    try {
      const body = {
        gstin: gstinNorm,
        address: form.address.trim(),
        openingBalance: form.openingBalance === '' ? 0 : Number(form.openingBalance),
        name: form.name.trim(),
        phone: form.phone.trim(),
        email: form.email.trim(),
        leadTimeDays: leadTimeOf(form.leadTimeDays),
        paymentTermsDays: form.paymentTermsDays === '' ? null : Number(form.paymentTermsDays),
      };
      if (editing) {
        await updateSupplierV2(rid, supplier._id, body);
      } else {
        await createSupplierV2(rid, body);
      }
      onSaved?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save this supplier');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError('');
    try {
      await deleteSupplierV2(rid, supplier._id);
      onSaved?.();
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not delete this supplier');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SheetShell title={editing ? `Edit ${supplier.name}` : 'Add supplier'} onClose={onClose}>
      <label className="block text-xs font-medium text-slate-600" htmlFor="sup-name">Name</label>
      <input
        id="sup-name" value={form.name} onChange={set('name')}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      <div className="mt-3 grid grid-cols-2 gap-2">
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="sup-phone">Phone</label>
          <input
            id="sup-phone" value={form.phone} onChange={set('phone')}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600" htmlFor="sup-email">Email</label>
          <input
            id="sup-email" type="email" value={form.email} onChange={set('email')}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
          />
        </div>
      </div>

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="sup-gstin">GSTIN</label>
      <input
        id="sup-gstin" value={form.gstin} onChange={set('gstin')} maxLength={20} autoCapitalize="characters"
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm uppercase outline-none focus:border-slate-400"
      />
      {gstinOk && <p className="mt-1 text-xs text-slate-500">State code {gstinNorm.slice(0, 2)}</p>}

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="sup-address">Address</label>
      <input
        id="sup-address" value={form.address} onChange={set('address')}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="sup-opening">Opening balance (₹ owed)</label>
      <input
        id="sup-opening" type="number" inputMode="decimal" min="0" step="any" value={form.openingBalance} onChange={set('openingBalance')}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="sup-lead">Lead time (days)</label>
      <input
        id="sup-lead" type="number" inputMode="numeric" min="0" value={form.leadTimeDays} onChange={set('leadTimeDays')}
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      <label className="mt-3 block text-xs font-medium text-slate-600" htmlFor="sup-terms">Payment terms (days)</label>
      <input
        id="sup-terms" type="number" inputMode="numeric" min="0" max="365" step="1" value={form.paymentTermsDays} onChange={set('paymentTermsDays')}
        placeholder="None"
        className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-slate-400"
      />

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="mt-4 flex gap-2">
        <button type="button" onClick={onClose}
                className="min-h-[44px] flex-1 rounded-lg border border-slate-200 text-sm font-medium text-slate-700">
          Back
        </button>
        <button type="button" onClick={save} disabled={busy || !form.name.trim()}
                className="min-h-[44px] flex-1 rounded-lg bg-slate-900 text-sm font-medium text-white disabled:opacity-40">
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>

      {editing && (
        <button type="button" onClick={remove} disabled={busy}
                className="mt-3 min-h-[44px] w-full rounded-lg border border-red-200 text-sm font-medium text-red-700 disabled:opacity-40">
          Delete
        </button>
      )}
    </SheetShell>
  );
}

function SuppliersTab({ rid }) {
  const restaurant = useRestaurant();
  const ledgerOn = restaurant?.flags?.supplierBillsV2 === true;
  const [suppliers, setSuppliers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(null);
  const [creating, setCreating] = useState(false);
  const [summary, setSummary] = useState(new Map());
  const [ledgerFor, setLedgerFor] = useState(null);
  // ledgerKey is bumped after a payment so the open ledger remounts and reloads.
  const [ledgerKey, setLedgerKey] = useState(0);
  const [paying, setPaying] = useState(null);

  const load = useCallback(async () => {
    if (!rid) return;
    setLoading(true);
    setError('');
    try {
      const { data } = await listSuppliersV2(rid);
      setSuppliers(data?.suppliers || []);
      if (ledgerOn) {
        try {
          const { data: sum } = await suppliersSummary(rid);
          setSummary(new Map((sum?.suppliers || []).map((r) => [r.supplierId, r])));
        } catch { setSummary(new Map()); }
      }
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load suppliers');
    } finally {
      setLoading(false);
    }
  }, [rid, ledgerOn]);

  useEffect(() => { load(); }, [load]);

  // The summary keeps archived suppliers that still carry a balance (spec §15.3);
  // they are not in the active list, so list them apart (ledger only, no edit).
  const activeIds = new Set(suppliers.map((s) => s._id));
  const archivedOwed = ledgerOn ? [...summary.values()].filter((r) => !activeIds.has(r.supplierId) && r.balance !== 0) : [];

  return (
    <div>
      <div className="mt-3 flex items-center justify-between">
        <p className="text-sm text-slate-600">{suppliers.length} supplier{suppliers.length === 1 ? '' : 's'}</p>
        <button type="button" onClick={() => setCreating(true)}
                className="min-h-[44px] rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700">
          Add supplier
        </button>
      </div>

      {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="mt-3 text-sm text-slate-500">Loading…</p>}
      {!loading && !error && suppliers.length === 0 && <p className="mt-6 text-sm text-slate-500">No suppliers yet.</p>}

      <ul className="mt-3 space-y-2">
        {suppliers.map((s) => <SupplierRow key={s._id} s={s} onEdit={setEditing} summary={ledgerOn ? summary.get(s._id) : null} onLedger={ledgerOn ? setLedgerFor : null} />)}
      </ul>

      {archivedOwed.length > 0 && (
        <>
          <h3 className="mt-5 text-sm font-medium text-slate-900">Archived with a balance</h3>
          <ul className="mt-2 space-y-2">
            {archivedOwed.map((r) => (
              <li key={r.supplierId} className="flex gap-2">
                <div className="flex min-h-[56px] min-w-0 flex-1 items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2">
                  <span className="truncate text-sm font-medium text-slate-700">{r.name}</span>
                  <span className="shrink-0 text-right text-xs">
                    <span className="block font-medium text-slate-900">{r.balance >= 0 ? `Owe ${money(r.balance)}` : `Advance ${money(-r.balance)}`}</span>
                    {r.overdue > 0 && <span className="block text-red-700">{money(r.overdue)} overdue</span>}
                  </span>
                </div>
                <button type="button" onClick={() => setLedgerFor({ _id: r.supplierId, name: r.name })} aria-label={`Ledger for ${r.name}`}
                        className="min-h-[56px] shrink-0 rounded-xl border border-slate-200 px-3 text-xs font-medium text-slate-700">Ledger</button>
              </li>
            ))}
          </ul>
        </>
      )}

      {(creating || editing) && (
        <SupplierSheet
          rid={rid}
          supplier={editing}
          onClose={() => { setCreating(false); setEditing(null); }}
          onSaved={() => { setCreating(false); setEditing(null); load(); }}
        />
      )}

      {/* Hidden while paying: SheetShell closes on Esc per mounted sheet, so stacking would close both. */}
      {ledgerFor && !paying && (
        <SupplierLedgerSheet
          key={ledgerKey}
          rid={rid}
          supplierId={ledgerFor._id}
          supplierName={ledgerFor.name}
          onClose={() => { setLedgerFor(null); load(); }}
          onPay={() => setPaying(ledgerFor)}
        />
      )}

      {paying && (
        <RecordPaymentSheet
          rid={rid}
          supplierId={paying._id}
          supplierName={paying.name}
          onClose={() => setPaying(null)}
          onSaved={() => { setPaying(null); setLedgerKey((k) => k + 1); load(); }}
        />
      )}
    </div>
  );
}

/**
 * Order supplies — Slice 6 (spec §8). Three tabs over one purchasing model:
 * what to order (server-computed reorder suggestions), the purchase orders
 * already in flight or closed, and the supplier book those orders send to.
 *
 * `initialTab` exists purely so tests can land straight on a tab without
 * simulating a click through the tab bar first.
 */
export default function OrderSuppliesV2({ initialTab = 'toOrder' }) {
  const restaurant = useRestaurant();
  const rid = restaurant?._id;

  const [tab, setTab] = useState(initialTab);
  const [openPo, setOpenPo] = useState(null);
  // Bumped whenever PoSheet reports a change (send, mark-sent, confirm,
  // cancel) so the currently-active list tab remounts and reloads — the two
  // tabs and the sheet each own their own data, and this is the one signal
  // that ties them back together.
  const [refreshKey, setRefreshKey] = useState(0);

  const handleDrafted = useCallback((po) => setOpenPo(po), []);
  const handlePoChanged = useCallback(() => setRefreshKey((k) => k + 1), []);

  return (
    <div className="mx-auto w-full max-w-2xl px-3 pb-24 pt-4 lg:max-w-5xl lg:px-6">
      <h1 className="text-xl font-semibold tracking-tight text-slate-900">Order supplies</h1>

      <div role="tablist" className="mt-3 flex gap-1 border-b border-slate-200">
        {TABS.map(([key, label]) => (
          <button
            key={key}
            role="tab"
            type="button"
            aria-selected={tab === key}
            onClick={() => setTab(key)}
            className={`min-h-[44px] px-3 text-sm font-medium ${
              tab === key ? 'border-b-2 border-slate-900 text-slate-900' : 'text-slate-500'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'toOrder' && <ToOrderTab key={refreshKey} rid={rid} onDrafted={handleDrafted} />}
      {tab === 'orders' && <OrdersTab key={refreshKey} rid={rid} onOpen={setOpenPo} />}
      {tab === 'suppliers' && <SuppliersTab rid={rid} />}

      {openPo && (
        <PoSheet po={openPo} rid={rid} onClose={() => setOpenPo(null)} onChanged={handlePoChanged} />
      )}
    </div>
  );
}
