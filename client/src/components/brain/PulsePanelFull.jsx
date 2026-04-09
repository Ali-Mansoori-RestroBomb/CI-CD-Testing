import DailyPulseCard from '../owner/DailyPulseCard.jsx';

export default function PulsePanelFull({ data, refetch }) {
  const pulse = data;

  if (!pulse || !(pulse.order_count > 0 || pulse.summary || pulse.highlights?.length || pulse.actions?.length)) {
    return (
      <div className="py-12 text-center text-sm text-gray-400">
        No pulse data for this period.
      </div>
    );
  }

  return (
    <div>
      {/* Reuse existing DailyPulseCard for the core metrics */}
      <DailyPulseCard pulse={pulse} />

      {/* Expanded: Full actions list */}
      {pulse.actions?.length > 1 && (
        <div className="mb-4 rounded-2xl border border-violet-100 bg-violet-50/60 p-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-violet-700">
            All Actions ({pulse.actions.length})
          </h4>
          <ul className="space-y-2">
            {pulse.actions.map((action, i) => (
              <li
                key={i}
                className="rounded-xl bg-white/90 px-3 py-2.5 text-sm text-violet-900 shadow-sm"
              >
                <span className="mr-2 text-violet-400">{i + 1}.</span>
                {action}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Expanded: All highlights */}
      {pulse.highlights?.length > 0 && (
        <div className="mb-4 rounded-2xl border border-indigo-100 bg-indigo-50/60 p-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-indigo-700">
            All Highlights ({pulse.highlights.length})
          </h4>
          <ul className="space-y-1.5 pl-4 list-disc text-sm text-gray-800">
            {pulse.highlights.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Expanded: Full dead hours */}
      {pulse.dead_hours?.length > 0 && (
        <div className="mb-4 rounded-2xl border border-gray-200 bg-gray-50/80 p-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-600">
            Dead Hours (last week)
          </h4>
          <div className="flex flex-wrap gap-2">
            {pulse.dead_hours.map((slot, i) => (
              <span
                key={i}
                className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs text-gray-700 shadow-sm"
              >
                {slot}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Expanded: Full top items */}
      {pulse.top_items?.length > 3 && (
        <div className="mb-4 rounded-2xl border border-gray-200 bg-gray-50/80 p-4">
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-600">
            All Top Dishes ({pulse.top_items.length})
          </h4>
          <div className="space-y-1.5">
            {pulse.top_items.map((d, i) => (
              <div
                key={`${d.name}-${i}`}
                className="flex items-center justify-between rounded-xl bg-white px-3 py-2 shadow-sm"
              >
                <span className="text-sm text-gray-800">{d.name}</span>
                <span className="text-sm font-medium text-gray-600">{d.quantity} sold</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="mt-4 text-center">
        <button
          type="button"
          onClick={refetch}
          className="rounded-lg border border-violet-200 px-4 py-2 text-sm font-medium text-violet-700 hover:bg-violet-50"
        >
          Refresh Pulse
        </button>
      </div>
    </div>
  );
}
