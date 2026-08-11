import { useEffect, useState, useCallback } from 'react';
import { FINANCE_METRICS } from '../../../config/financeMetrics.js';
import { getGroupMe, getGroupTargets, putGroupTarget, decideGroupTarget, deleteGroupTarget } from '../../../api/group.js';
import { Panel, SectionTitle, ReportHead, LoadingState, ErrorState, Figure } from '../reports/ui.jsx';

function CheckIcon() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 6 8 15l-4-4" />
    </svg>
  );
}
function ClockIcon() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="10" cy="10" r="7" /><path d="M10 6v4l2.5 2" />
    </svg>
  );
}

const inrPlain = (n) => Number(n || 0).toLocaleString('en-IN');

/** How a stored value reads back to a human. Money is per-day; ratio is a percentage. */
function displayValue(metric, value) {
  if (value === null || value === undefined) return null;
  return metric.kind === 'money' ? `₹${inrPlain(value)} / day` : `${value}%`;
}

/**
 * The chain's finance targets.
 *
 * Every metric is listed whether or not it has a target — an absent row would
 * make "no target" indistinguishable from "metric not supported", and the CFO
 * would have no way to discover what they are allowed to set.
 */
export default function TargetsTab() {
  const [rows, setRows] = useState([]);
  const [branches, setBranches] = useState([]);
  const [member, setMember] = useState(undefined);
  const [drafts, setDrafts] = useState({});
  // Per-metric input unit for money targets. The STORED value is always
  // per-day; this only decides what the CFO types, because owners think in
  // monthly figures and doing the division in their head is where mistakes
  // of a factor of thirty come from.
  const [units, setUnits] = useState({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [me, data] = await Promise.all([getGroupMe(), getGroupTargets()]);
      setMember(me?.member ?? null);
      setBranches(me?.branches || []);
      setRows(data?.targets || []);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not load targets.');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // `member` is null for the chain owner. Only the owner decides proposals —
  // deliberately not `finance:approve`, which the CFO holds for expenses.
  const isOwner = member === null;
  const canPropose = isOwner || (member?.permissions || []).includes('finance');

  const chainRowFor = (key) => rows.find((r) => r.metric === key && r.scope === 'chain') || null;

  /** What a typed figure means once stored: money is always per-day. */
  const perDayValue = (metric, raw) => {
    const n = Number(raw);
    if (metric.kind !== 'money' || units[metric.key] !== 'month') return n;
    return Math.round((n / 30) * 100) / 100;
  };

  const save = async (metric) => {
    const raw = drafts[metric.key];
    setBusy(metric.key); setError('');
    try {
      await putGroupTarget({ metric: metric.key, scope: 'chain', value: perDayValue(metric, raw) });
      setDrafts((d) => ({ ...d, [metric.key]: undefined }));
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not save that target.');
    } finally { setBusy(''); }
  };

  const decide = async (id, action) => {
    setBusy(id); setError('');
    try { await decideGroupTarget(id, action, ''); await load(); }
    catch (e) { setError(e?.response?.data?.error || e?.message || 'Could not record that decision.'); }
    finally { setBusy(''); }
  };

  const clear = async (id) => {
    setBusy(id); setError('');
    try { await deleteGroupTarget(id); await load(); }
    catch (e) { setError(e?.response?.data?.error || e?.message || 'Could not clear that target.'); }
    finally { setBusy(''); }
  };

  return (
    <div className="space-y-4">
      <ReportHead
        eyebrow="Targets"
        title="Chain targets"
        hint="One number per metric. Every branch inherits it unless you override that branch."
      />
      {loading && <LoadingState />}
      {error && <ErrorState message={error} />}
      {!loading && (
        <Panel>
          <SectionTitle hint={isOwner
            ? 'Your changes apply straight away.'
            : 'Your changes go to the chain owner to approve.'}>
            Every metric
          </SectionTitle>
          <ul className="divide-y divide-ledger-line">
            {FINANCE_METRICS.map((m) => {
              const row = chainRowFor(m.key);
              const current = displayValue(m, row?.value);
              const draft = drafts[m.key];
              const inputId = `target-${m.key}`;
              return (
                <li key={m.key} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ledger-ink">{m.label}</p>
                    <p className="text-xs text-ledger-muted">
                      {m.direction === 'min' ? 'Aim to stay above' : 'Aim to stay below'}
                      {' · '}
                      {m.kind === 'money' ? 'per day' : 'percentage'}
                    </p>
                    {row?.pending ? (
                      <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-warning-50 px-2 py-0.5 text-[11px] font-semibold text-warning-700">
                        <ClockIcon />
                        {displayValue(m, row.pending.value)} proposed
                        {row.pending.proposedByName ? ` by ${row.pending.proposedByName}` : ''}
                        {isOwner ? '' : ' — waiting for the owner'}
                      </p>
                    ) : null}
                  </div>

                  <div className="text-right">
                    <p className="text-sm">
                      {current ? <Figure size="sm" className="font-semibold">{current}</Figure> : <span className="text-ledger-faint">No target</span>}
                    </p>
                    {row?.value !== null && row?.value !== undefined ? (
                      <p className="inline-flex items-center gap-1 text-[11px] text-success-700"><CheckIcon />Active</p>
                    ) : null}
                  </div>

                  {canPropose ? (
                    <div className="flex flex-col items-end gap-1">
                      <div className="flex items-center gap-2">
                        <label className="sr-only" htmlFor={inputId}>{`${m.label} target`}</label>
                        <input
                          id={inputId}
                          type="number"
                          min="0"
                          inputMode="decimal"
                          value={draft ?? ''}
                          onChange={(e) => setDrafts((d) => ({ ...d, [m.key]: e.target.value }))}
                          placeholder={m.kind === 'money' ? 'amount' : '%'}
                          className="w-28 rounded-md border border-ledger-line px-2 py-1.5 text-sm text-ledger-ink"
                        />
                        {m.kind === 'money' ? (
                          <>
                            <label className="sr-only" htmlFor={`${inputId}-unit`}>{`${m.label} target period`}</label>
                            <select
                              id={`${inputId}-unit`}
                              value={units[m.key] || 'day'}
                              onChange={(e) => setUnits((u) => ({ ...u, [m.key]: e.target.value }))}
                              className="rounded-md border border-ledger-line px-2 py-1.5 text-xs text-ledger-muted"
                            >
                              <option value="day">per day</option>
                              <option value="month">per month</option>
                            </select>
                          </>
                        ) : null}
                        <button
                          type="button"
                          disabled={busy === m.key || draft === undefined || draft === ''}
                          onClick={() => save(m)}
                          className="rounded-md bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-40"
                        >
                          {`Save ${m.label}`}
                        </button>
                      </div>
                      {/* Show the number that will actually be stored, before it
                          is stored. A monthly figure silently divided by 30 is
                          how a target ends up wrong by a factor of thirty with
                          nobody able to see where it happened. */}
                      {m.kind === 'money' && units[m.key] === 'month' && draft ? (
                        <p className="text-[11px] text-ledger-muted">
                          Saves as ₹{inrPlain(perDayValue(m, draft))} / day
                        </p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* An executive never sees a control that will 403 — a primary
                      action that dead-ends reads as broken software rather than
                      as a boundary. Same rule as BranchStatusBoard. */}
                  {isOwner && row?.pending ? (
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={busy === row.id} onClick={() => decide(row.id, 'approve')}
                        className="rounded-md bg-success-50 px-3 py-1.5 text-xs font-semibold text-success-700 hover:bg-success-100 disabled:opacity-40">
                        Approve
                      </button>
                      <button type="button" disabled={busy === row.id} onClick={() => decide(row.id, 'reject')}
                        className="rounded-md bg-danger-50 px-3 py-1.5 text-xs font-semibold text-danger-700 hover:bg-danger-100 disabled:opacity-40">
                        Reject
                      </button>
                    </div>
                  ) : null}

                  {isOwner && row && row.value !== null && row.value !== undefined ? (
                    <button type="button" disabled={busy === row.id} onClick={() => clear(row.id)}
                      className="text-xs font-medium text-danger-600 hover:underline disabled:opacity-40">
                      Clear
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          {branches.length > 1 ? (
            <p className="mt-3 text-xs text-ledger-muted">
              These apply to all {branches.length} branches, including any branch you open later.
            </p>
          ) : null}
        </Panel>
      )}
    </div>
  );
}
