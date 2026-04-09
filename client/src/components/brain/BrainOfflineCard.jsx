export default function BrainOfflineCard({
  onRetry,
  message = 'Brain service is temporarily offline',
}) {
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-center">
      <p className="mb-1 text-sm font-medium text-amber-900">{message}</p>
      <p className="mb-4 text-xs text-amber-700">
        The AI engine will reconnect automatically
      </p>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex items-center rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-medium text-amber-900 transition hover:bg-amber-100 focus:outline-none focus:ring-2 focus:ring-amber-400 focus:ring-offset-2"
      >
        Retry
      </button>
    </div>
  );
}
