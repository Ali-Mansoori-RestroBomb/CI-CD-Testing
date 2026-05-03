/**
 * Renders a small pending-sync indicator when an aggregator order is
 * waiting for Dyno's app to confirm an operator action.
 * Returns null when there's no pending action.
 */
export default function DynoSyncStatus({ order }) {
  const code = order?.dynoStatusCode;
  if (!code || ![1, 3, 5].includes(code)) return null;
  const label = code === 1 ? 'Sending Accept to Dyno…'
              : code === 3 ? 'Sending Mark Ready to Dyno…'
              : 'Sending Reject to Dyno…';
  return (
    <div className="inline-flex items-center gap-1 text-xs text-amber-700">
      <span className="inline-block w-2 h-2 bg-amber-500 rounded-full animate-pulse"></span>
      {label}
    </div>
  );
}
