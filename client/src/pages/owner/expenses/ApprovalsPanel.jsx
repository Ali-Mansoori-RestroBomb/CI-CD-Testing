import { useState, useEffect, useCallback } from 'react';
import { listPending, approveExpense, rejectExpense, getExpenseSettings, updateExpenseSettings } from '../../../api/expenses.js';
import Card from '../../../components/ui/Card.jsx';
import Button from '../../../components/ui/Button.jsx';
import Input from '../../../components/ui/Input.jsx';
import Alert from '../../../components/ui/Alert.jsx';

const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtDate = (d) => { try { return new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }); } catch { return ''; } };

export default function ApprovalsPanel({ restaurantId, canEditThreshold = true }) {
  const [rows, setRows] = useState([]);
  const [threshold, setThreshold] = useState('');
  const [savedThreshold, setSavedThreshold] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [thresholdSaving, setThresholdSaving] = useState(false);

  const load = useCallback(async () => {
    if (!restaurantId) return;
    setLoading(true);
    try {
      // GET /expenses/settings is owner-only on the server (403 for managers) — a manager
      // viewing credit approvals must not call it, or the whole panel fails to load.
      if (!canEditThreshold) {
        const pending = await listPending(restaurantId);
        setRows(pending.data?.expenses || []);
        setError('');
        return;
      }
      const [pending, settings] = await Promise.all([listPending(restaurantId), getExpenseSettings(restaurantId)]);
      setRows(pending.data?.expenses || []);
      const t = settings.data?.approvalThreshold ?? 2000;
      setSavedThreshold(t);
      setThreshold(String(t));
      setError('');
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not load approvals');
    } finally {
      setLoading(false);
    }
  }, [restaurantId, canEditThreshold]);

  useEffect(() => { load(); }, [load]);

  const decide = async (id, kind) => {
    setBusyId(id);
    setError('');
    try {
      if (kind === 'approve') await approveExpense(restaurantId, id);
      else await rejectExpense(restaurantId, id); // TODO(M3): capture a rejection reason via a prompt/modal
      setRows((rs) => rs.filter((r) => r._id !== id));
    } catch (err) {
      setError(err?.response?.data?.error || 'Action failed');
    } finally {
      setBusyId(null);
    }
  };

  const saveThreshold = async () => {
    const t = Number(threshold);
    if (!Number.isFinite(t) || t < 0) { setError('Threshold must be 0 or more'); return; }
    setThresholdSaving(true);
    try {
      const res = await updateExpenseSettings(restaurantId, { approvalThreshold: t });
      setSavedThreshold(res.data?.approvalThreshold ?? t);
      setError('');
    } catch (err) {
      setError(err?.response?.data?.error || 'Could not save threshold');
    } finally {
      setThresholdSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {canEditThreshold && (
        <Card title="Approval threshold">
          <p className="mb-2 text-sm text-gray-500">Manager/cashier entries at or above this amount need your approval. Owner entries are always auto-approved.</p>
          <div className="flex items-end gap-2">
            <div className="w-40">
              <Input label="Threshold (₹)" name="threshold" type="number" min="0" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
            </div>
            <Button type="button" onClick={saveThreshold} disabled={thresholdSaving}>{thresholdSaving ? 'Saving…' : 'Save'}</Button>
            {savedThreshold != null && <span className="pb-2 text-xs text-gray-400">Current: {formatINR(savedThreshold)}</span>}
          </div>
        </Card>
      )}

      <Card title="Pending approvals">
        {error && <Alert variant="error" className="mb-3">{error}</Alert>}
        {loading && !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">Loading…</p>
        ) : !rows.length ? (
          <p className="py-6 text-center text-sm text-gray-500">Nothing waiting for approval.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {rows.map((r) => (
              <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="text-sm">
                  <span className="font-semibold">{formatINR(r.amount)}</span>{' '}
                  {r.paymentMode === 'credit' && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">Credit</span>}{' '}
                  <span className="capitalize text-gray-600">{r.type}</span>{' · '}
                  <span className="text-gray-600">{r.category?.name || '—'}</span>{' · '}
                  <span className="text-gray-500">{r.paidTo || '—'} · by {r.spentBy?.name || '—'} · {fmtDate(r.occurredAt)}</span>
                </div>
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="secondary" disabled={busyId === r._id} onClick={() => decide(r._id, 'reject')}>Reject</Button>
                  <Button type="button" size="sm" disabled={busyId === r._id} onClick={() => decide(r._id, 'approve')}>Approve</Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
