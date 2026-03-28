import { useState } from 'react';

export default function LaunchpadStep({
  label,
  description,
  completed,
  locked,
  lockReason,
  children,
  completedSummary,
  actionLabel,
  onAction,
}) {
  const [expanded, setExpanded] = useState(false);

  if (locked) {
    return (
      <div className="rounded-xl border border-gray-100 bg-gray-50 p-4">
        <div className="flex items-center gap-3">
          <span className="text-lg">🔒</span>
          <div>
            <p className="text-sm font-medium text-gray-400">{label}</p>
            {lockReason && <p className="text-xs text-gray-400">{lockReason}</p>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`rounded-xl border transition ${
        completed ? 'border-green-200 bg-green-50/50' : 'border-gray-200 bg-white'
      }`}
    >
      <div className="flex w-full items-center gap-3 p-4">
        <span
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
            completed ? 'bg-green-600 text-white' : 'border-2 border-gray-300 text-gray-400'
          }`}
        >
          {completed ? '✓' : ''}
        </span>
        <button
          type="button"
          disabled={completed}
          onClick={() => !completed && setExpanded((e) => !e)}
          className="min-w-0 flex-1 rounded-lg text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 disabled:cursor-default"
        >
          <p className={`text-sm font-semibold ${completed ? 'text-green-900' : 'text-gray-900'}`}>{label}</p>
          {completed && completedSummary && <p className="mt-0.5 text-xs text-green-700">{completedSummary}</p>}
          {!completed && description && <p className="mt-0.5 text-xs text-gray-500">{description}</p>}
        </button>
        {completed && onAction && actionLabel && (
          <button
            type="button"
            onClick={onAction}
            className="shrink-0 text-xs font-medium text-primary-600 hover:text-primary-700"
          >
            {actionLabel}
          </button>
        )}
        {!completed && (
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="shrink-0 rounded p-1 text-gray-400 hover:bg-gray-100"
            aria-label={expanded ? 'Collapse' : 'Expand'}
          >
            <svg
              className={`h-4 w-4 transition ${expanded ? 'rotate-180' : ''}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth={2}
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </button>
        )}
      </div>
      {expanded && !completed && children && <div className="border-t border-gray-100 px-4 pb-4 pt-3">{children}</div>}
    </div>
  );
}
