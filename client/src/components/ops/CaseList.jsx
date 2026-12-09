import { useCallback, useEffect, useState } from 'react';
import { listOpsCases, decideOpsCase, reverseOpsCase } from '../../api/opsIncentives.js';

// The staff app passes its own set (same endpoints, but a dead session must not log the dashboard out).
const DASHBOARD_API = { list: listOpsCases, decide: decideOpsCase, reverse: reverseOpsCase };

/**
 * The decisions inbox: cases a rule raised, for someone to apply, waive or
 * (once applied) reverse. Shared by the chain console (`scope = {}`) and an
 * outlet's Ops page (`scope = { restaurantId }`).
 *
 * Apply may only LOWER the proposed amount (the server refuses more); Waive
 * needs a reason; Reverse needs a reason and is shown only to `canReverse`.
 * First decision wins on the server — a 409 here means someone got there first,
 * so we say so and re-read the list.
 *
 * No `dark:` variants: the client Tailwind config has no `darkMode` key.
 */

const STATUSES = [
  { key: 'pending', label: 'Pending' },
  { key: 'applied', label: 'Applied' },
  { key: 'waived', label: 'Waived' },
  { key: 'reversed', label: 'Reversed' },
];
const WAIT_FLAG_DAYS = 7;
const DAY_MS = 86400000;

const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : '');
const ymdLabel = (ymd) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || '');
  if (!m) return ymd || '';
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
};
const waitingDays = (c) => {
  const t = new Date(c.createdAt).getTime();
  return Number.isFinite(t) ? Math.floor((Date.now() - t) / DAY_MS) : 0;
};

const inputClass = 'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';

function CaseRow({ c, scope, branchName, canReverse, canDecide, onDone, onNotice, api }) {
  const [panel, setPanel] = useState(null); // null | 'apply' | 'waive' | 'reverse'
  const [amount, setAmount] = useState(String(c.proposedAmount ?? ''));
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const open = (which) => { setPanel(which); setError(''); setReason(''); setAmount(String(c.proposedAmount ?? '')); };

  const submit = async () => {
    let body;
    if (panel === 'apply') {
      const n = amount.trim() === '' ? NaN : Number(amount);
      if (!Number.isFinite(n) || !(n > 0)) { setError('Amount must be greater than 0.'); return; }
      if (n > c.proposedAmount) { setError(`Amount cannot be more than the proposed ${inr(c.proposedAmount)}.`); return; }
      body = { action: 'apply', amount: n, reason: reason.trim() };
    } else if (panel === 'waive') {
      if (!reason.trim()) { setError('Give a reason to waive.'); return; }
      body = { action: 'waive', reason: reason.trim() };
    } else {
      if (!reason.trim()) { setError('Give a reason to reverse.'); return; }
      body = { reason: reason.trim() };
    }
    setError('');
    setBusy(true);
    try {
      if (panel === 'reverse') await api.reverse(scope, c._id, body);
      else await api.decide(scope, c._id, body);
      setPanel(null);
      onDone();
    } catch (err) {
      const status = err?.response?.status;
      const data = err?.response?.data || {};
      if (status === 409) {
        // reverseCase says "settled" when payroll already took the money; any other 409 keeps its own message.
        if (panel === 'reverse') {
          onNotice(/settled/i.test(data.error || '') ? "Already paid in a salary run — can't reverse." : (data.error || 'Could not reverse this case.'));
        } else {
          onNotice(`Already decided by ${data.decidedBy?.name || 'someone else'}`);
        }
        setPanel(null);
        onDone();
      } else if (status === 403 && c.cooOnly) {
        onNotice('Only the COO or owner can decide this one.');
        setPanel(null);
      } else {
        setError(data.error || 'Could not save that.');
      }
    } finally {
      setBusy(false);
    }
  };

  const waited = c.status === 'pending' ? waitingDays(c) : 0;
  const by = c.decision?.by?.name || 'someone';

  return (
    <li className="rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-gray-900">{c.staffName}</p>
          <p className="text-xs text-gray-500">
            {cap(c.staffRole)}{branchName ? ` · ${branchName}` : ''} · {c.ruleName}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${c.effect === 'incentive' ? 'bg-success-100 text-success-700' : 'bg-danger-100 text-danger-700'}`}>
            {inr(c.proposedAmount)} {c.effect === 'incentive' ? 'incentive' : 'penalty'}
          </span>
          {c.cooOnly && <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-xs font-medium text-gray-700">Manager — COO decides</span>}
          {waited > WAIT_FLAG_DAYS && (
            <span className="rounded-full border border-warning-200 bg-warning-100 px-2.5 py-0.5 text-xs font-medium text-warning-700">Waiting {waited} days</span>
          )}
        </div>
      </div>

      <ul className="mt-2 space-y-0.5">
        {(c.evidence || []).map((e, i) => (
          <li key={`${e.ymd}-${i}`} className="text-xs text-gray-600">
            <span className="font-medium text-gray-700">{ymdLabel(e.ymd)}</span>
            {e.label ? ` · ${e.label}` : ''}{e.outcome ? ` · ${String(e.outcome).replace(/_/g, ' ')}` : ''}
          </li>
        ))}
      </ul>

      {c.status === 'applied' && <p className="mt-2 text-sm text-gray-800">{`Applied by ${by} · ${inr(c.amount)}`}</p>}
      {c.status === 'waived' && (
        <p className="mt-2 text-sm text-gray-800">{`Waived by ${by}`}{c.decision?.reason ? ` — ${c.decision.reason}` : ''}</p>
      )}
      {c.status === 'reversed' && (
        <p className="mt-2 text-sm text-gray-800">{`Reversed${c.decision?.by?.name ? ` (decided by ${c.decision.by.name})` : ''}`}</p>
      )}

      {c.status === 'pending' && !canDecide && <p className="mt-3 text-xs text-gray-500">View only</p>}

      {!panel && ((c.status === 'pending' && canDecide) || (c.status === 'applied' && canReverse)) && (
        <div className="mt-3 flex flex-wrap gap-2">
          {c.status === 'pending' && (
            <>
              <button type="button" onClick={() => open('apply')} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700">Apply</button>
              <button type="button" onClick={() => open('waive')} className="rounded-lg bg-gray-100 px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-200">Waive</button>
            </>
          )}
          {c.status === 'applied' && canReverse && (
            <button type="button" onClick={() => open('reverse')} className="rounded-lg bg-gray-100 px-3 py-1.5 text-sm font-semibold text-gray-700 hover:bg-gray-200">Reverse</button>
          )}
        </div>
      )}

      {panel && (
        <div className="mt-3 space-y-3 rounded-lg bg-gray-50 p-3">
          {panel === 'apply' && (
            <>
              <div>
                <label htmlFor={`cl-amt-${c._id}`} className="block text-sm font-medium text-gray-700">Amount (₹)</label>
                <input id={`cl-amt-${c._id}`} type="number" inputMode="decimal" min="0" step="any" max={c.proposedAmount} className={inputClass}
                  value={amount} onChange={(e) => setAmount(e.target.value)} />
                <p className="mt-1 text-xs text-gray-500">You can lower this from the proposed {inr(c.proposedAmount)}, not raise it.</p>
              </div>
              <div>
                <label htmlFor={`cl-note-${c._id}`} className="block text-sm font-medium text-gray-700">Note (optional)</label>
                <input id={`cl-note-${c._id}`} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            </>
          )}
          {panel !== 'apply' && (
            <div>
              <label htmlFor={`cl-why-${c._id}`} className="block text-sm font-medium text-gray-700">Reason</label>
              <input id={`cl-why-${c._id}`} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
          )}
          {error && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={submit} className="rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60">
              {`Confirm ${panel}`}
            </button>
            <button type="button" onClick={() => setPanel(null)} className="rounded-lg bg-white px-3 py-1.5 text-sm font-semibold text-gray-600 ring-1 ring-gray-200 hover:bg-gray-100">Cancel</button>
          </div>
        </div>
      )}
    </li>
  );
}

export default function CaseList({ scope = {}, canReverse = false, canDecide = true, branches = [], onCount, initialStatus = 'pending', api = DASHBOARD_API }) {
  const [status, setStatus] = useState(initialStatus);
  const [cases, setCases] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const rid = scope?.restaurantId;

  const load = useCallback(() => {
    api.list(rid ? { restaurantId: rid } : {}, { status })
      .then((d) => {
        setCases(d?.cases || []);
        setLoadError('');
        if (onCount && typeof d?.pendingCount === 'number') onCount(d.pendingCount);
      })
      .catch((err) => { setCases([]); setLoadError(err?.response?.data?.error || 'Could not load decisions.'); });
  // onCount is a setter from the parent; a changing identity must not refetch.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rid, status, api]);

  useEffect(() => { load(); }, [load]);

  const nameOf = (id) => branches.find((b) => b.restaurantId === String(id))?.name || '';

  return (
    <div className="space-y-4">
      <div role="tablist" aria-label="Case status" className="flex flex-wrap gap-2">
        {STATUSES.map((s) => (
          <button key={s.key} type="button" role="tab" aria-selected={status === s.key} onClick={() => { setStatus(s.key); setNotice(''); }}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${status === s.key ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
            {s.label}
          </button>
        ))}
      </div>

      {notice && <p role="status" className="rounded-lg bg-warning-50 px-3 py-2 text-sm text-warning-800">{notice}</p>}
      {loadError && <p role="alert" className="rounded-lg bg-danger-50 px-3 py-2 text-sm text-danger-700">{loadError}</p>}

      {cases && cases.length === 0 && !loadError && (
        <p className="rounded-xl border border-dashed border-gray-300 px-4 py-8 text-center text-sm text-gray-500">
          {status === 'pending' ? 'Nothing waiting for a decision.' : `No ${status} cases.`}
        </p>
      )}

      <ul className="space-y-2">
        {(cases || []).map((c) => (
          <CaseRow key={c._id} c={c} scope={rid ? { restaurantId: rid } : {}} branchName={rid ? '' : nameOf(c.restaurantId)}
            canReverse={canReverse} canDecide={canDecide} onDone={load} onNotice={setNotice} api={api} />
        ))}
      </ul>
    </div>
  );
}
