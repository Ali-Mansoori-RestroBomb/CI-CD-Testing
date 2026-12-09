import { useState, useEffect, useCallback } from 'react';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import { getEnvelope, startEnvelope, createEnvelopeDeposit, voidEnvelopeDeposit } from '../../../api/cashEnvelope.js';
import { uploadReceipt } from '../../../api/expenses.js';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;
const dateStr = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }); } catch { return ''; } };
const todayStr = () => new Date().toISOString().slice(0, 10);

/**
 * Cash in the envelope (counted cash kept out of the drawer at close, waiting for a
 * bank deposit). Three states: not started, started (balance + deposit action), and
 * a combined recent list of additions (from shift closes) + deposits.
 *
 * Styled like OnlineDrawer.jsx — Card component, same money() formatting.
 */
export default function EnvelopeCard({ rid, canStart = false, canVoid = false }) {
  const [loading, setLoading] = useState(true);
  const [envelope, setEnvelope] = useState(null);
  const [error, setError] = useState('');
  // A failed GET is NOT "not started": showing the Start form then invites an
  // accidental restart (startedAt moves to now, every close since the real start
  // silently drops out). A load failure gets its own view with Retry.
  const [loadError, setLoadError] = useState('');

  const refresh = useCallback(() => {
    if (!rid) return;
    return getEnvelope(rid, {})
      .then(({ data }) => { setEnvelope(data); setLoadError(''); })
      .catch((e) => setLoadError(e.response?.data?.error || 'Could not load the envelope'))
      .finally(() => setLoading(false));
  }, [rid]);

  useEffect(() => { refresh(); }, [refresh]);

  const retry = () => { setLoading(true); setLoadError(''); refresh(); };

  const [startAmount, setStartAmount] = useState('');
  const [starting, setStarting] = useState(false);
  const handleStart = () => {
    const amt = Number(startAmount);
    if (!Number.isFinite(amt) || amt < 0) { setError('Enter a valid amount'); return; }
    setStarting(true); setError('');
    startEnvelope(rid, { openingBalance: amt })
      .then(refresh)
      .catch((e) => setError(e.response?.data?.error || 'Could not start the envelope'))
      .finally(() => setStarting(false));
  };

  // Owner-only: change the starting amount while no live deposit exists (the
  // server's conditional upsert is the real guard). Keeps the existing startedAt.
  const [editingStart, setEditingStart] = useState(false);
  const [newOpening, setNewOpening] = useState('');
  const [savingStart, setSavingStart] = useState(false);
  const handleChangeStart = () => {
    const amt = Number(newOpening);
    if (newOpening === '' || !Number.isFinite(amt) || amt < 0) { setError('Enter a valid amount'); return; }
    setSavingStart(true); setError('');
    startEnvelope(rid, { openingBalance: amt, startedAt: envelope.startedAt })
      .then(() => { setEditingStart(false); return refresh(); })
      .catch((e) => setError(e.response?.data?.error || 'Could not change the starting amount'))
      .finally(() => setSavingStart(false));
  };

  const [depositOpen, setDepositOpen] = useState(false);
  const [voidingId, setVoidingId] = useState(null);
  const handleVoid = (id) => {
    if (!window.confirm('Void this deposit? This cannot be undone.')) return;
    setVoidingId(id); setError('');
    voidEnvelopeDeposit(rid, id, 'voided from envelope')
      .then(refresh)
      .catch((e) => setError(e.response?.data?.error || 'Could not void the deposit'))
      .finally(() => setVoidingId(null));
  };

  if (loading) {
    return <Card title="Envelope"><p className="text-sm text-gray-400">Loading…</p></Card>;
  }

  if (loadError || !envelope) {
    return (
      <Card title="Envelope">
        <p className="mb-2 text-sm text-red-600">{loadError || 'Could not load the envelope'}</p>
        <Button variant="secondary" className="w-full" onClick={retry}>Retry</Button>
      </Card>
    );
  }

  if (envelope.started !== true) {
    return (
      <Card title="Envelope">
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
        {canStart ? (
          <>
            <p className="mb-2 text-sm text-gray-600">Start the envelope — how much cash is in it right now?</p>
            <Input type="number" min={0} inputMode="decimal" value={startAmount}
              onChange={(e) => setStartAmount(e.target.value)} placeholder="Amount in the envelope" />
            <Button className="mt-3 w-full" onClick={handleStart} loading={starting}>Start</Button>
          </>
        ) : (
          <p className="text-sm text-gray-500">Ask the owner to start the envelope.</p>
        )}
      </Card>
    );
  }

  const latestAddition = (envelope.additions || [])[0];
  const recent = buildRecent(envelope);
  const hasLiveDeposit = (envelope.deposits || []).some((d) => !d.voided);
  const canChangeStart = canStart && !hasLiveDeposit;

  return (
    <Card title="Envelope">
      {error && <p className="mb-2 text-sm text-red-600">{error}</p>}
      <p className="tabular-nums text-3xl font-black text-gray-900">{money(envelope.balance)}</p>
      {latestAddition && (
        <p className="mt-1 text-sm text-green-600">
          +{money(latestAddition.amount)} from close on {dateStr(latestAddition.closedAt)}
        </p>
      )}
      <Button className="mt-3 w-full" onClick={() => setDepositOpen(true)}>Deposit to bank</Button>

      {canChangeStart && !editingStart && (
        <button
          type="button"
          onClick={() => { setNewOpening(String(envelope.openingBalance ?? '')); setEditingStart(true); setError(''); }}
          className="mt-2 text-xs font-medium text-gray-600 hover:underline"
        >
          Change starting amount
        </button>
      )}
      {canChangeStart && editingStart && (
        <div className="mt-3 rounded-lg border border-gray-200 p-3">
          <label htmlFor="envelope-opening" className="mb-1 block text-sm font-medium text-gray-700">Starting amount (₹)</label>
          <input id="envelope-opening" type="number" min={0} inputMode="decimal" value={newOpening}
            onChange={(e) => setNewOpening(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditingStart(false)} disabled={savingStart}>Cancel</Button>
            <Button onClick={handleChangeStart} loading={savingStart}>Save starting amount</Button>
          </div>
        </div>
      )}

      {recent.length > 0 && (
        <div className="mt-4 divide-y divide-gray-50 border-t border-gray-100 pt-2">
          {recent.map((row) => (
            <div key={row.key} className="flex items-center justify-between py-2 text-sm">
              <span className={row.voided ? 'text-gray-400 line-through' : 'text-gray-700'}>
                {row.label}
                {row.voided && <span className="ml-1 text-xs text-gray-400">(voided)</span>}
              </span>
              <span className="flex items-center gap-2">
                <span className={`tabular-nums font-semibold ${
                  row.voided ? 'text-gray-400 line-through' : row.kind === 'addition' ? 'text-green-600' : 'text-red-600'
                }`}>
                  {row.kind === 'addition' ? '+' : '−'}{money(row.amount)}
                </span>
                {row.kind === 'deposit' && !row.voided && canVoid && (
                  <button
                    type="button"
                    onClick={() => handleVoid(row.id)}
                    disabled={voidingId === row.id}
                    className="text-xs font-medium text-red-600 hover:underline disabled:opacity-50"
                  >
                    Void
                  </button>
                )}
              </span>
            </div>
          ))}
        </div>
      )}

      {depositOpen && (
        <DepositSheet
          rid={rid}
          balance={envelope.balance}
          onClose={() => setDepositOpen(false)}
          onDeposited={() => { setDepositOpen(false); refresh(); }}
        />
      )}
    </Card>
  );
}

function buildRecent(envelope) {
  const additions = (envelope.additions || []).map((a) => ({
    key: `a-${a.shiftId}`, kind: 'addition', label: `Close on ${dateStr(a.closedAt)}`,
    amount: a.amount, at: a.closedAt, voided: false,
  }));
  const deposits = (envelope.deposits || []).map((d) => ({
    key: `d-${d.id}`, id: d.id, kind: 'deposit',
    label: d.note ? d.note : `Deposit on ${dateStr(d.depositedAt)}`,
    amount: d.amount, at: d.depositedAt, voided: !!d.voided,
  }));
  return [...additions, ...deposits].sort((a, b) => new Date(b.at) - new Date(a.at));
}

function DepositSheet({ rid, balance, onClose, onDeposited }) {
  const [amount, setAmount] = useState(String(balance ?? ''));
  const [depositedAt, setDepositedAt] = useState(todayStr());
  const [note, setNote] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const handleFile = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true); setReceiptUrl('');
    uploadReceipt(rid, file)
      .then((r) => setReceiptUrl(r.data?.url || ''))
      // A failed upload must not block saving the deposit without a receipt.
      .catch(() => setReceiptUrl(''))
      .finally(() => setUploading(false));
  };

  const submit = () => {
    setSaving(true); setError('');
    const body = { amount: Number(amount), note: note.trim(), receiptUrl };
    // Only send depositedAt when it was changed from today. A bare "YYYY-MM-DD"
    // parses as UTC midnight (05:30 IST) — before most shifts open and possibly
    // before the envelope's start that day — so send business noon IST instead.
    if (depositedAt && depositedAt !== todayStr()) body.depositedAt = `${depositedAt}T12:00:00+05:30`;
    createEnvelopeDeposit(rid, body)
      .then(() => onDeposited?.())
      .catch((e) => setError(e.response?.data?.error || 'Could not save the deposit'))
      .finally(() => setSaving(false));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-black/50" onClick={onClose} aria-hidden />
      <div className="relative z-10 w-full max-w-md rounded-t-2xl bg-white p-4 shadow-xl sm:rounded-2xl">
        <h3 className="mb-3 text-base font-bold">Deposit to bank</h3>
        {error && <p className="mb-2 text-sm text-red-600">{error}</p>}

        <Input label="Amount (₹)" type="number" min={0} inputMode="decimal"
          value={amount} onChange={(e) => setAmount(e.target.value)} />

        <label htmlFor="envelope-deposit-date" className="mb-1 mt-3 block text-sm font-medium text-gray-700">Date</label>
        <input id="envelope-deposit-date" type="date" max={todayStr()} value={depositedAt}
          onChange={(e) => setDepositedAt(e.target.value)}
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />

        <label htmlFor="envelope-deposit-note" className="mb-1 mt-3 block text-sm font-medium text-gray-700">Note (optional)</label>
        <input id="envelope-deposit-note" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />

        <label htmlFor="envelope-deposit-receipt" className="mb-1 mt-3 block text-sm font-medium text-gray-700">Receipt (optional)</label>
        <input id="envelope-deposit-receipt" aria-label="Receipt" type="file" accept="image/*,application/pdf"
          onChange={handleFile} className="block w-full text-sm" />
        {uploading && <p className="mt-1 text-xs text-gray-400">Uploading…</p>}

        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={submit} loading={saving} disabled={uploading}>Save</Button>
        </div>
      </div>
    </div>
  );
}
