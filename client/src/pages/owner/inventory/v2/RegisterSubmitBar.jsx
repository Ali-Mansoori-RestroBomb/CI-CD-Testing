/**
 * Sticky footer for the register.
 *
 * Sticky because the register is filled in one-handed while walking a walk-in;
 * a submit button at the bottom of a scrolling list is one nobody reaches.
 *
 * The button mirrors the SERVER's two gates exactly — `submitRegister` in
 * server/src/controllers/v2/register.controller.js refuses on any uncounted row
 * AND on any row where `requiresReason(band)` holds without a reason, which is
 * amber as well as red. This bar used to enable Submit on count-completeness
 * alone and describe only `summary.red`, so an operator with one unexplained
 * AMBER row saw a live button, tapped it, and got a 400 back naming rows they
 * had no way to find. Enabling a button the server will refuse is worse than
 * disabling one, because the refusal arrives after the walk is over.
 *
 * Reopen is shown only to an owner. The server enforces that too
 * (`reopenRegister` in the same controller); hiding it here just avoids
 * offering a button that will refuse.
 */
export default function RegisterSubmitBar({ summary, rows = [], status, busy, onSubmit, onReopen, isOwner }) {
  const counted = summary?.counted ?? 0;
  const due = summary?.due ?? 0;
  const toCount = Math.max(0, due - counted);
  const toExplain = rows.filter(
    (r) => (r.band === 'amber' || r.band === 'red') && !r.varianceReason,
  ).length;
  const canSubmit = due > 0 && toCount === 0 && toExplain === 0;

  // One blocker at a time, in the order the operator hits them: you cannot
  // explain a variance on a row you have not counted yet.
  const hint = status === 'missed'
    ? 'Closed unmarked — nobody counted this day'
    : status === 'submitted'
    ? 'Closed for today'
    : toCount > 0
      ? `${toCount} still to count`
      : toExplain > 0
        ? `${toExplain} ${toExplain === 1 ? 'row needs' : 'rows need'} a reason`
        : 'Everything counted';

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white/95 px-3 py-2 backdrop-blur">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 lg:max-w-4xl lg:px-3">
        <span
          data-testid="submit-hint"
          className={`text-xs font-medium ${
            status === 'missed' || (status !== 'submitted' && (toCount > 0 || toExplain > 0))
              ? 'text-slate-600'
              : 'text-emerald-700'
          }`}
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
            type="button"
            onClick={onSubmit}
            disabled={busy || !canSubmit}
            className="min-h-[44px] shrink-0 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white disabled:opacity-40"
          >
            {busy ? 'Closing…' : 'Close the day'}
          </button>
        )}
      </div>
    </div>
  );
}
