import { useState, useEffect, useCallback } from 'react';
import { getGroupApprovals, actGroupApproval } from '../../../api/group.js';
import { inr, Panel, SectionTitle, ReportHead, LoadingState, ErrorState, ViewOnlyTag } from '../reports/ui.jsx';

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 8.5l3.2 3.2L13 4.5" />
    </svg>
  );
}
function XIcon() {
  return (
    <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

export default function ApprovalsTab() {
  const [branches, setBranches] = useState([]);
  const [totalPending, setTotalPending] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(null); // `${restaurantId}:${expenseId}`
  const [rowError, setRowError] = useState({}); // key -> message

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const data = await getGroupApprovals();
      setBranches(data?.branches || []);
      setTotalPending(data?.totalPending ?? 0);
    } catch (e) {
      setError(e?.response?.data?.error || 'Failed to load approvals');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const decide = async (rid, exp, action) => {
    const key = `${rid}:${exp.id}`;
    setBusy(key);
    setRowError((m) => ({ ...m, [key]: '' }));
    try {
      await actGroupApproval(rid, exp.id, action);
      setBranches((bs) =>
        bs.map((b) => (b.restaurantId === rid ? { ...b, pending: b.pending.filter((p) => p.id !== exp.id) } : b))
      );
      setTotalPending((n) => Math.max(0, n - 1));
    } catch (e) {
      setRowError((m) => ({ ...m, [key]: e?.response?.data?.error || 'Action failed' }));
    } finally {
      setBusy(null);
    }
  };

  const anyPending = branches.some((b) => (b.pending || []).length > 0);

  return (
    <div className="space-y-4">
      <ReportHead
        eyebrow="Approvals"
        title="Pending expenses"
        hint={`${totalPending} awaiting your review`}
      />
      {loading && <LoadingState label="Loading pending approvals…" />}
      {error && <ErrorState message={error} />}
      {!loading && !error && (
        <>
          {!anyPending && (
            <Panel>
              <p className="py-6 text-center text-sm text-ledger-faint">Nothing to approve — every branch is clear.</p>
            </Panel>
          )}
          {anyPending && branches.map((b) => {
            const pending = b.pending || [];
            if (pending.length === 0) return null;
            const viewOnly = b.access === 'view';
            return (
              <Panel key={b.restaurantId}>
                <SectionTitle
                  right={viewOnly ? <ViewOnlyTag /> : null}
                  hint={viewOnly ? 'Approve from the branch itself.' : undefined}
                >
                  {b.name}
                </SectionTitle>
                <div className="divide-y divide-ledger-line">
                  {pending.map((exp) => {
                    const key = `${b.restaurantId}:${exp.id}`;
                    const isBusy = busy === key;
                    const err = rowError[key];
                    return (
                      <div key={exp.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <div className="flex items-baseline gap-2">
                            <span className="font-mono text-sm font-semibold tabular-nums text-ledger-ink">{inr(exp.amount)}</span>
                            <span className="text-sm text-ledger-ink">{exp.categoryName || exp.subCategory || exp.type}</span>
                            {exp.isCredit && <span className="ml-2 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700">Credit</span>}
                          </div>
                          <p className="mt-0.5 text-xs text-ledger-muted">
                            {exp.paidTo || '—'} · {exp.occurredAt ? new Date(exp.occurredAt).toLocaleDateString('en-IN') : '—'} · logged by {exp.loggedByName || '—'}
                          </p>
                          {err && <p className="mt-1 text-xs text-danger-600">{err}</p>}
                        </div>
                        {!viewOnly && (
                          <div className="flex shrink-0 gap-2">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => decide(b.restaurantId, exp, 'approve')}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-success-50 px-2.5 py-1.5 text-xs font-medium text-success-700 transition hover:bg-success-100 disabled:opacity-50"
                            >
                              <CheckIcon />Approve
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => decide(b.restaurantId, exp, 'reject')}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-danger-50 px-2.5 py-1.5 text-xs font-medium text-danger-700 transition hover:bg-danger-100 disabled:opacity-50"
                            >
                              <XIcon />Reject
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Panel>
            );
          })}
        </>
      )}
    </div>
  );
}
