import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getChainSuppliers, getChainSupplierSuggestions, createChainSupplier, updateChainSupplier, getChainSupplierStatement,
  previewChainPayment, createChainPayment, voidChainPayment, applyChainAdvance,
} from '../../../api/supplierCredit.js';
import { getGroupMe } from '../../../api/group.js';
import PaySheet from '../../../pages/owner/expenses/suppliers/PaySheet.jsx';
import { downloadStatementPdf, downloadStatementXlsx } from '../../../pages/owner/expenses/purchases/purchaseExport.js';
import { balanceLabel } from '../../../pages/owner/expenses/suppliers/balance.js';

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;

/** Chain: what the chain owes each supplier, across outlets; link outlet suppliers; pay from head office. */
export default function SuppliersTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [linking, setLinking] = useState(false);
  const [paying, setPaying] = useState(null);
  const [statement, setStatement] = useState(null);
  const [editing, setEditing] = useState(null);
  // Fail closed: until we know who's asking, nobody gets Pay / Link. The
  // server enforces this too (finance:approve or the bare `finance` grant),
  // but a view-only member should never see a button that 403s.
  const [canAct, setCanAct] = useState(false);

  const load = useCallback(() => {
    Promise.all([getGroupMe().catch(() => null), getChainSuppliers()])
      .then(([me, suppliers]) => {
        const isOwner = !!me && me.member === null;
        const perms = me?.member?.permissions || [];
        setCanAct(isOwner || perms.includes('finance') || perms.includes('finance:approve'));
        setData(suppliers);
      })
      .catch((e) => setError(e?.response?.data?.error || 'Could not load suppliers'));
  }, []);
  useEffect(() => { load(); }, [load]);

  const openStatement = async (c) => {
    try { setStatement({ c, st: await getChainSupplierStatement(c.id) }); } catch (e) { setError(e?.response?.data?.error || 'Could not load the statement'); }
  };

  // Undo a head-office payment from its statement row. The server refuses (403)
  // when it paid a bill at a view-only branch.
  const voidPayment = async (r) => {
    if (!window.confirm('Void this head-office payment? Its bills go back to unpaid. This cannot be undone.')) return;
    try {
      await voidChainPayment(r.id, 'voided from chain console');
      const c = statement?.c;
      load();
      if (c) setStatement({ c, st: await getChainSupplierStatement(c.id) });
    } catch (e) { setError(e?.response?.data?.error || 'Could not void'); }
  };

  const [applying, setApplying] = useState(null);
  // Apply each payment still holding advance (head office and linked outlets), oldest first.
  const spendAdvance = async (c) => {
    setApplying(c.id);
    try {
      for (const p of c.advancePayments || []) await applyChainAdvance(p.id);
    } catch (e) {
      setError(e?.response?.data?.error || 'Could not use the advance');
    } finally {
      setApplying(null);
      load();
    }
  };

  // Memoized so PaySheet's preview effect (which depends on `base`) doesn't re-fire every render.
  const payBase = useMemo(() => (paying ? { chainSupplierId: paying.id } : {}), [paying?.id]);

  if (error) return <p role="alert" className="text-sm text-red-600">{error}</p>;
  if (!data) return <p className="text-sm text-ledger-faint">Loading…</p>;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-sm text-ledger-muted">Owed across outlets: <span className="font-semibold text-ledger-ink">{inr(data.chainSuppliers.reduce((s, c) => s + c.due, 0) + data.unlinked.reduce((s, u) => s + u.due, 0))}</span></p>
        {canAct && <button type="button" onClick={() => setLinking(true)} className="rounded-lg border border-ledger-line bg-ledger-card px-3 py-1.5 text-sm font-medium">Link suppliers</button>}
      </div>
      {!canAct && <p className="text-sm text-ledger-faint">View only — you can see dues but not pay or link suppliers.</p>}

      <ul className="divide-y divide-ledger-line overflow-hidden rounded-xl border border-ledger-line bg-ledger-card">
        {data.chainSuppliers.length === 0 && <li className="px-4 py-4 text-sm text-ledger-faint">No chain suppliers yet. Link the same supplier across outlets to pay them from head office.</li>}
        {data.chainSuppliers.map((c) => (
          <li key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="font-medium text-ledger-ink">{c.name}</p>
              <p className="text-xs text-ledger-faint">{c.byBranch.length} outlet{c.byBranch.length === 1 ? '' : 's'} owed{c.advance > 0 ? ` · advance ${inr(c.advance)}` : ''}</p>
            </div>
            <div className="flex items-center gap-3">
              <span className="font-semibold text-ledger-ink">{inr(c.due)}</span>
              <button type="button" onClick={() => openStatement(c)} className="text-sm text-ledger-muted hover:text-ledger-ink">Statement</button>
              {canAct && <button type="button" onClick={() => setEditing(c)} className="text-sm text-ledger-muted hover:text-ledger-ink">Edit</button>}
              {canAct && c.advance > 0 && c.due > 0 && (c.advancePayments || []).length > 0 && (
                <button type="button" disabled={applying === c.id} onClick={() => spendAdvance(c)} className="rounded-lg border border-ledger-line px-3 py-1.5 text-sm font-medium disabled:opacity-50">
                  {applying === c.id ? 'Applying...' : `Use advance ${inr(c.advance)}`}
                </button>
              )}
              {canAct && <button type="button" onClick={() => setPaying(c)} className="rounded-lg bg-ledger-ink px-3 py-1.5 text-sm font-medium text-white">Pay</button>}
            </div>
          </li>
        ))}
      </ul>

      {data.unlinked.length > 0 && (
        <div>
          <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-ledger-faint">Not linked</p>
          <ul className="divide-y divide-ledger-line rounded-xl border border-ledger-line bg-ledger-card">
            {data.unlinked.map((u) => (
              <li key={`${u.restaurantId}|${u.supplierId}`} className="flex justify-between px-4 py-2 text-sm">
                <span>{u.name} <span className="text-ledger-faint">· {u.branchName}</span></span><span className="font-medium">{inr(u.due)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {statement && (
        <div className="rounded-xl border border-ledger-line bg-ledger-card p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="font-medium">{statement.c.name} — statement · {Math.round(statement.st.closing) < 0 ? balanceLabel(statement.st.closing) : `owed ${balanceLabel(statement.st.closing)}`}</p>
            <div className="flex gap-2 text-sm">
              <button type="button" onClick={() => downloadStatementXlsx(statement.c.name, statement.st)}>Excel</button>
              <button type="button" onClick={() => downloadStatementPdf(statement.c.name, statement.st)}>PDF</button>
              <button type="button" onClick={() => setStatement(null)}>Close</button>
            </div>
          </div>
          <ul className="text-sm">
            {statement.st.rows.map((r) => (
              <li key={`${r.kind}-${r.id}`} className="flex justify-between border-t border-ledger-line py-1">
                <span>{new Date(r.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} · {r.branchName} · {r.kind === 'bill' ? 'Credit bill' : `Payment (${r.mode})`}</span>
                <span className="inline-flex items-center gap-2">
                  {r.kind === 'bill' ? '+' : '−'}{inr(r.amount)} · bal {balanceLabel(r.balance)}
                  {canAct && r.kind === 'payment' && r.headOffice && (
                    <button type="button" onClick={() => voidPayment(r)} className="text-xs text-ledger-faint hover:text-red-600">Void</button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {editing && <EditSheet supplier={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {linking && <LinkSheet onClose={() => setLinking(false)} onLinked={() => { setLinking(false); load(); }} />}
      <PaySheet open={!!paying} title={paying ? `Pay ${paying.name} from head office` : ''} base={payBase}
        preview={previewChainPayment} submit={createChainPayment} onClose={() => setPaying(null)} onPaid={() => { setPaying(null); load(); }} />
    </div>
  );
}

function LinkSheet({ onClose, onLinked }) {
  const [suggestions, setSuggestions] = useState(null);
  const [available, setAvailable] = useState([]);
  const [picked, setPicked] = useState({});
  const [error, setError] = useState('');
  // Link by hand: one name, and at most one outlet supplier per branch.
  const [manualName, setManualName] = useState('');
  const [manualPick, setManualPick] = useState({});
  useEffect(() => {
    getChainSupplierSuggestions()
      .then((d) => { setSuggestions(d.suggestions || []); setAvailable(d.available || []); })
      .catch(() => setSuggestions([]));
  }, []);

  const manualLinks = Object.entries(manualPick).filter(([, sid]) => sid).map(([restaurantId, supplierId]) => ({ restaurantId, supplierId }));
  const linkManual = async () => {
    try { await createChainSupplier({ name: manualName.trim(), links: manualLinks }); onLinked(); } catch (e) { setError(e?.response?.data?.error || 'Could not link'); }
  };

  const link = async (s) => {
    const links = s.links.filter((l) => picked[l.supplierId]).map((l) => ({ restaurantId: l.restaurantId, supplierId: l.supplierId }));
    try { await createChainSupplier({ name: s.name, links }); onLinked(); } catch (e) { setError(e?.response?.data?.error || 'Could not link'); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" role="dialog" aria-modal="true" aria-label="Link suppliers">
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
        <h2 className="mb-1 text-lg font-semibold">Link suppliers</h2>
        <p className="mb-4 text-sm text-gray-500">These outlet suppliers share a name. Tick only the ones that really are the same supplier — "local vendor" at two outlets is usually two people.</p>
        {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
        {!suggestions && <p className="text-sm text-gray-500">Loading…</p>}
        {suggestions?.length === 0 && <p className="mb-3 text-sm text-gray-500">No matching names to suggest.</p>}
        {suggestions?.map((s) => {
          const count = s.links.filter((l) => picked[l.supplierId]).length;
          return (
            <div key={s.name} className="mb-4 rounded-xl border border-gray-200 p-3">
              <p className="mb-2 font-medium">{s.name}</p>
              {s.links.map((l) => (
                <label key={l.supplierId} className="flex items-center gap-2 py-1 text-sm">
                  <input type="checkbox" checked={!!picked[l.supplierId]} onChange={() => setPicked((p) => ({ ...p, [l.supplierId]: !p[l.supplierId] }))} />
                  {l.branchName}
                </label>
              ))}
              <button type="button" disabled={count === 0} onClick={() => link(s)} className="mt-2 rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
                {`Link ${count} supplier${count === 1 ? '' : 's'} as ${s.name}`}
              </button>
            </div>
          );
        })}
        {available.length > 0 && (
          <div className="mb-4 rounded-xl border border-gray-200 p-3">
            <p className="mb-1 font-medium">Link by hand</p>
            <p className="mb-2 text-xs text-gray-500">For the same supplier saved under different names. Pick it at each outlet that buys from it.</p>
            <label className="mb-2 block text-sm">
              <span className="mb-1 block text-gray-700">Chain supplier name</span>
              <input aria-label="Chain supplier name" value={manualName} onChange={(e) => setManualName(e.target.value)} maxLength={120}
                className="w-full rounded-lg border border-gray-300 px-3 py-1.5" />
            </label>
            {available.map((b) => (
              <label key={b.restaurantId} className="flex items-center justify-between gap-2 py-1 text-sm">
                <span className="text-gray-700">{b.branchName}</span>
                <select aria-label={`${b.branchName} supplier`} value={manualPick[b.restaurantId] || ''}
                  onChange={(e) => setManualPick((m) => ({ ...m, [b.restaurantId]: e.target.value }))}
                  className="max-w-[60%] rounded-lg border border-gray-300 px-2 py-1">
                  <option value="">Not linked</option>
                  {b.suppliers.map((x) => <option key={x.supplierId} value={x.supplierId}>{x.name}</option>)}
                </select>
              </label>
            ))}
            <button type="button" disabled={!manualName.trim() || manualLinks.length === 0} onClick={linkManual}
              className="mt-2 rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">
              {`Link ${manualLinks.length} supplier${manualLinks.length === 1 ? '' : 's'}`}
            </button>
          </div>
        )}
        <div className="flex justify-end"><button type="button" onClick={onClose} className="text-sm text-gray-600">Close</button></div>
      </div>
    </div>
  );
}

/** Rename a chain supplier, unlink outlets from it, or deactivate it (which drops its links). */
function EditSheet({ supplier, onClose, onSaved }) {
  const [name, setName] = useState(supplier.name);
  const [kept, setKept] = useState(() => new Set(supplier.links.map((l) => l.supplierId)));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const links = supplier.links.filter((l) => kept.has(l.supplierId)).map((l) => ({ restaurantId: l.restaurantId, supplierId: l.supplierId }));

  const run = async (body) => {
    setSaving(true); setError('');
    try { await updateChainSupplier(supplier.id, body); onSaved(); }
    catch (e) { setError(e?.response?.data?.error || 'Could not save'); }
    finally { setSaving(false); }
  };
  const deactivate = () => {
    if (!window.confirm(`Deactivate ${supplier.name}? Its outlet suppliers are unlinked; past payments stay.`)) return;
    run({ isActive: false });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/30 sm:items-center" role="dialog" aria-modal="true" aria-label={`Edit ${supplier.name}`}>
      <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl">
        <h2 className="mb-3 text-lg font-semibold">Edit {supplier.name}</h2>
        {error && <p role="alert" className="mb-2 text-sm text-red-600">{error}</p>}
        <label className="mb-3 block text-sm">
          <span className="mb-1 block font-medium text-gray-800">Name</span>
          <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className="w-full rounded-lg border border-gray-300 px-3 py-2" />
        </label>
        <p className="mb-1 text-sm font-medium text-gray-800">Linked outlet suppliers</p>
        <p className="mb-2 text-xs text-gray-500">Untick to unlink. Past head-office payments keep what they paid.</p>
        {supplier.links.map((l) => (
          <label key={l.supplierId} className="flex items-center gap-2 py-1 text-sm">
            <input type="checkbox" checked={kept.has(l.supplierId)}
              onChange={() => setKept((k) => { const n = new Set(k); if (n.has(l.supplierId)) n.delete(l.supplierId); else n.add(l.supplierId); return n; })} />
            {l.branchName}{l.supplierName ? ` · ${l.supplierName}` : ''}
          </label>
        ))}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button type="button" disabled={saving} onClick={deactivate} className="text-sm text-red-600 disabled:opacity-40">Deactivate</button>
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-gray-600">Cancel</button>
            <button type="button" disabled={saving || !name.trim() || links.length === 0} onClick={() => run({ name: name.trim(), links })}
              className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40">Save</button>
          </div>
        </div>
        {links.length === 0 && <p className="mt-2 text-xs text-gray-500">To unlink every outlet, deactivate it instead.</p>}
      </div>
    </div>
  );
}
