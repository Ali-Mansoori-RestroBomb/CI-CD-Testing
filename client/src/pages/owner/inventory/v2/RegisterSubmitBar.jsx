/**
 * Sticky footer for the register.
 *
 * Sticky because the register is filled in one-handed while walking a walk-in;
 * a submit button at the bottom of a scrolling list is one nobody reaches.
 *
 * Reopen is shown only to an owner. The server enforces that too
 * (`reopenRegister` in `server/src/controllers/v2/register.controller.js`);
 * hiding it here just avoids offering a button that will refuse.
 */
export default function RegisterSubmitBar({ summary, status, busy, onSubmit, onReopen, isOwner }) {
  const counted = summary?.counted ?? 0;
  const due = summary?.due ?? 0;
  const canSubmit = due > 0 && counted >= due;

  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white px-3 py-2">
      <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3">
        <span data-testid="submit-hint" className="text-xs text-slate-600">
          {status === 'submitted'
            ? 'Closed for today'
            : `${counted} of ${due} counted${summary?.red ? ` · ${summary.red} to explain` : ''}`}
        </span>

        {status === 'submitted' ? (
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
            className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-sm font-medium text-white disabled:opacity-40"
          >
            {busy ? 'Submitting…' : 'Submit'}
          </button>
        )}
      </div>
    </div>
  );
}
