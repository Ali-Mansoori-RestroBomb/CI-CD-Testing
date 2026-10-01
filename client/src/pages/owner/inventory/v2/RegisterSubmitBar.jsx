/**
 * Sticky footer for the register.
 *
 * Sticky because the register is filled in one-handed while walking a walk-in;
 * a submit button at the bottom of a scrolling list is one nobody reaches.
 *
 * Close is usable once anything is counted. A missing reason is always fixed
 * first (the server refuses without one). Uncounted rows: owner/manager
 * confirm and close with allowUncounted; a cashier is taken to them. Spec D7.
 */
import { useState } from 'react';
import SheetShell from './SheetShell.jsx';

const PARTIAL_CLOSE_ROLES = new Set(['owner', 'manager']);

export default function RegisterSubmitBar({
  summary, rows = [], status, busy, onSubmit, onReopen, isOwner, role,
  onJumpToReason, onJumpToUncounted,
}) {
  const [confirming, setConfirming] = useState(false);
  const counted = summary?.counted ?? 0;
  const due = summary?.due ?? 0;
  const toCount = Math.max(0, due - counted);
  const toExplain = rows.filter(
    (r) => (r.band === 'amber' || r.band === 'red') && !r.varianceReason,
  ).length;
  const mayLeaveUncounted = PARTIAL_CLOSE_ROLES.has(role);

  const hint = status === 'missed'
    ? 'Closed unmarked — nobody counted this day'
    : status === 'submitted'
      ? 'Closed for today'
      : counted === 0
        ? 'Count at least one item to close the day'
        : toExplain > 0
          ? `${toExplain} ${toExplain === 1 ? 'row needs' : 'rows need'} a reason`
          : toCount > 0
            ? (mayLeaveUncounted
              ? `${toCount} still to count`
              : `${toCount} still to count — an owner or manager can close with items uncounted`)
            : 'Everything counted';

  function onClose() {
    if (toExplain > 0) { onJumpToReason?.(); return; }
    if (toCount > 0) {
      if (mayLeaveUncounted) { setConfirming(true); return; }
      onJumpToUncounted?.();
      return;
    }
    onSubmit?.({ allowUncounted: false });
  }

  const ready = status === 'draft' && counted > 0 && toExplain === 0 && toCount === 0;

  // The confirm sheet is a SIBLING of the bar, not a child: the bar's
  // backdrop-blur makes it the containing block for `fixed` descendants, which
  // pinned the sheet (and its backdrop) inside the bar, cut off off-screen.
  return (
    <>
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-3 py-2 backdrop-blur">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 lg:max-w-4xl lg:px-3">
        <span
          data-testid="submit-hint"
          className={`text-xs font-medium ${ready || status === 'submitted' ? 'text-emerald-700' : 'text-slate-600'}`}
        >
          {hint}
        </span>

        {status === 'missed' ? null : status === 'submitted' ? (
          isOwner && (
            <button
              type="button"
              onClick={onReopen}
              disabled={busy}
              className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 disabled:opacity-40"
            >
              {busy ? 'Reopening…' : 'Reopen'}
            </button>
          )
        ) : (
          <button
            id="register-close"
            type="button"
            onClick={onClose}
            disabled={busy || counted === 0}
            className="min-h-[44px] shrink-0 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {busy ? 'Closing…' : 'Close the day'}
          </button>
        )}
      </div>
    </div>

      {confirming && (
        <SheetShell title="Close the day" onClose={() => setConfirming(false)}>
          <p className="text-sm text-slate-800">
            {toCount} not counted — they keep their current stock and stay due tomorrow. Close anyway?
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="min-h-[44px] rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => { setConfirming(false); onSubmit?.({ allowUncounted: true }); }}
              className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white"
            >
              Close anyway
            </button>
          </div>
        </SheetShell>
      )}
    </>
  );
}
