import { useState, useEffect } from 'react';

/**
 * Floating AI waiter widget.
 * When a nudge is active it shows an expandable card; when collapsed it shows a 48 px avatar.
 * When there's no nudge, renders nothing.
 */
export default function WaiterWidget({ nudge, onDismiss, onSilence, onQuickAction }) {
  const [expanded, setExpanded] = useState(false);

  // Auto-expand whenever a new nudge arrives
  useEffect(() => {
    if (nudge) setExpanded(true);
  }, [nudge]);

  if (!nudge) return null;

  if (!expanded) {
    return (
      <button
        type="button"
        onClick={() => setExpanded(true)}
        className="fixed bottom-20 right-4 z-30 relative flex h-12 w-12 items-center justify-center rounded-full bg-primary-600 text-white shadow-lg safe-area-inset-bottom"
        aria-label="Your waiter has a suggestion"
      >
        <span className="text-xl leading-none" aria-hidden="true">🧑‍🍳</span>
        <span
          className="badge-pulse pointer-events-none absolute -right-0.5 -top-0.5 h-4 w-4 rounded-full bg-red-500 border-2 border-white"
          aria-hidden="true"
        />
      </button>
    );
  }

  return (
    <div className="fixed bottom-20 right-4 z-30 flex flex-col items-end safe-area-inset-bottom">
      <div className="waiter-card-in w-72 rounded-2xl border border-gray-100 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start gap-3 p-4">
          <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-primary-100 text-xl leading-none">
            🧑‍🍳
          </div>
          <div className="min-w-0 flex-1">
            <p className="mb-0.5 text-xs font-semibold uppercase tracking-wide text-primary-600">
              Your Waiter
            </p>
            <p className="text-sm leading-snug text-gray-800">{nudge.message}</p>
          </div>
          <button
            type="button"
            onClick={() => { setExpanded(false); onDismiss(); }}
            className="flex-shrink-0 p-1 leading-none text-gray-400 hover:text-gray-600"
            aria-label="Dismiss suggestion"
          >
            ✕
          </button>
        </div>

        {/* Quick actions */}
        <div className="flex gap-2 px-4 pb-3">
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              onQuickAction(nudge.primaryAction);
            }}
            className="flex-1 rounded-xl bg-primary-600 py-2.5 text-sm font-semibold text-white"
          >
            {nudge.primaryAction.label}
          </button>
          <button
            type="button"
            onClick={() => {
              setExpanded(false);
              if ((nudge.secondaryAction?.type === 'chat' || nudge.secondaryAction?.type === 'water_order') && typeof onQuickAction === 'function') {
                onQuickAction(nudge.secondaryAction);
              } else {
                onDismiss();
              }
            }}
            className="flex-1 rounded-xl border border-gray-200 py-2.5 text-sm font-medium text-gray-600"
          >
            {nudge.secondaryAction.label}
          </button>
        </div>

        {/* Silence */}
        <div className="pb-3 text-center">
          <button
            type="button"
            onClick={onSilence}
            className="text-xs text-gray-400 underline underline-offset-2"
          >
            Don&apos;t disturb me
          </button>
        </div>
      </div>
    </div>
  );
}
