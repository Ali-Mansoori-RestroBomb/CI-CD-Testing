import { useEffect, useState, useCallback } from 'react';
import { FINANCE_METRICS } from '../../../config/financeMetrics.js';
import { getGroupMe, getGroupTargets, putGroupTarget, decideGroupTarget, deleteGroupTarget } from '../../../api/group.js';
import { Panel, SectionTitle, ReportHead, LoadingState, ErrorState, Figure, ViewOnlyTag } from '../reports/ui.jsx';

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
  const [tier, setTier] = useState(undefined);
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
  // Which metrics have their per-branch override list expanded. Nine metrics
  // × N branches on screen at once turns the one number that matters — the
  // chain default — into a needle in a grid, so this stays closed by default.
  const [open, setOpen] = useState({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [me, data] = await Promise.all([getGroupMe(), getGroupTargets()]);
      setTier(me?.tier);
      setMember(me?.member ?? null);
      setBranches(me?.branches || []);
      setRows(data?.targets || []);
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not load targets.');
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  // Ownership is determined by the tier returned from /group/me, not by the
  // absence of a member profile. Only the owner decides proposals —
  // deliberately not `finance:approve`, which the CFO holds for expenses.
  const isOwner = tier === 'owner';
  const canPropose = isOwner || (member?.permissions || []).includes('finance');

  const chainRowFor = (key) => rows.find((r) => r.metric === key && r.scope === 'chain') || null;
  const branchRowFor = (key, rid) =>
    rows.find((r) => r.metric === key && r.scope === 'branch' && r.restaurantId === rid) || null;

  // A branch-scope target survives its branch leaving the group — nothing
  // deletes it, so it silently reapplies if that branch rejoins later. It
  // must stay visible (and, for the owner, clearable) even though it will
  // never again match a row in `branches`.
  const branchIds = new Set(branches.map((b) => b.restaurantId));
  const orphanedRowsFor = (key) =>
    rows.filter((r) => r.metric === key && r.scope === 'branch' && !branchIds.has(r.restaurantId));
  const hasBranchRowFor = (key) => rows.some((r) => r.metric === key && r.scope === 'branch');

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

  const saveBranch = async (metric, rid) => {
    const dk = `${metric.key}:${rid}`;
    setBusy(dk); setError('');
    try {
      await putGroupTarget({ metric: metric.key, scope: 'branch', restaurantId: rid, value: perDayValue(metric, drafts[dk]) });
      setDrafts((d) => ({ ...d, [dk]: undefined }));
      await load();
    } catch (e) {
      setError(e?.response?.data?.error || e?.message || 'Could not save that override.');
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
                <li key={m.key} className="py-3">
                  <div className="flex flex-wrap items-center gap-3">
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
                  </div>

                  {/* branches.length > 1 alone stranded two cases: a one-branch
                      chain that already has a branch-scope override (it would
                      apply on the P&L with no way to see or clear it), and a
                      branch-scope row whose branch later left the group (never
                      listed, never clearable, silently reapplies if it rejoins).
                      A metric's own branch-scope rows keep the disclosure open
                      regardless of how many CURRENT branches there are. */}
                  {(branches.length > 1 || hasBranchRowFor(m.key)) && canPropose ? (
                    <div className="mt-2">
                      <button
                        type="button"
                        onClick={() => setOpen((o) => ({ ...o, [m.key]: !o[m.key] }))}
                        className="text-xs font-medium text-primary-700 hover:underline"
                      >
                        {`Override ${m.label} per branch`}
                      </button>

                      {/* Rendered only when asked for. Nine metrics × N branches
                          on screen at once turns the one number that matters —
                          the chain default — into a needle in a grid. */}
                      {open[m.key] ? (
                        <ul className="mt-2 space-y-2 rounded-lg border border-ledger-line bg-ledger-paper/60 p-3">
                          {branches.map((b) => {
                            const br = branchRowFor(m.key, b.restaurantId);
                            const dk = `${m.key}:${b.restaurantId}`;
                            const fieldId = `t-${m.key}-${b.restaurantId}`;
                            const viewOnly = b.access === 'view';
                            return (
                              <li key={b.restaurantId} className="flex flex-wrap items-center gap-2">
                                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                  <span className="truncate text-sm font-medium text-ledger-ink">{b.name}</span>
                                  {viewOnly && <ViewOnlyTag />}
                                </span>
                                <span className="text-[11px] text-ledger-muted">
                                  {br && br.value !== null && br.value !== undefined
                                    ? `Overridden to ${displayValue(m, br.value)}`
                                    : `Inherits ${displayValue(m, chainRowFor(m.key)?.value) || 'no target'}`}
                                </span>
                                {/* A view-only branch's target can't be overridden from this
                                    console — the server refuses it independently — so no
                                    input/Save is offered here; that would just 403. An
                                    existing override can still be dropped back to default
                                    below (that endpoint doesn't gate on branch access), so
                                    a franchise unit demoted to view-only after having one
                                    set isn't left stuck. */}
                                {!viewOnly && canPropose ? (
                                  <>
                                    <label className="sr-only" htmlFor={fieldId}>{`${m.label} target for ${b.name}`}</label>
                                    <input
                                      id={fieldId}
                                      type="number"
                                      min="0"
                                      inputMode="decimal"
                                      value={drafts[dk] ?? ''}
                                      onChange={(e) => setDrafts((d) => ({ ...d, [dk]: e.target.value }))}
                                      className="w-24 rounded-md border border-ledger-line px-2 py-1 text-sm text-ledger-ink"
                                    />
                                    <button
                                      type="button"
                                      disabled={busy === dk || !drafts[dk]}
                                      onClick={() => saveBranch(m, b.restaurantId)}
                                      className="rounded-md bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-40"
                                    >
                                      {`Save ${b.name}`}
                                    </button>
                                  </>
                                ) : null}
                                {isOwner && br ? (
                                  <button
                                    type="button"
                                    disabled={busy === br.id}
                                    onClick={() => clear(br.id)}
                                    className="text-xs font-medium text-ledger-muted hover:underline disabled:opacity-40"
                                  >
                                    {`Use the chain target for ${b.name}`}
                                  </button>
                                ) : null}
                              </li>
                            );
                          })}
                          {/* A branch-scope target whose branch is no longer in this
                              chain. It resolves to nothing on any live P&L today —
                              but it still exists, and would silently start applying
                              again if that branch ever rejoined, so it stays visible
                              and (owner only) clearable rather than vanishing from
                              the editor the moment the branch left. */}
                          {orphanedRowsFor(m.key).map((r) => (
                            <li key={r.id} className="flex flex-wrap items-center gap-2">
                              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                                <span className="truncate text-sm font-medium text-ledger-faint">
                                  Branch no longer in this chain
                                </span>
                              </span>
                              <span className="text-[11px] text-ledger-muted">
                                {r.value !== null && r.value !== undefined
                                  ? `Was overridden to ${displayValue(m, r.value)}`
                                  : r.pending
                                    ? `${displayValue(m, r.pending.value)} still pending`
                                    : 'No active target'}
                              </span>
                              {/* Owner only — the same "never render a control that
                                  will 403" rule as everywhere else on this screen.
                                  deleteTarget is owner-only, so an executive gets the
                                  row without a button that would just fail. */}
                              {isOwner ? (
                                <button
                                  type="button"
                                  disabled={busy === r.id}
                                  onClick={() => clear(r.id)}
                                  className="text-xs font-medium text-danger-600 hover:underline disabled:opacity-40"
                                >
                                  Clear
                                </button>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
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
