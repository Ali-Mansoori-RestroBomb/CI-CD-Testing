export default function AvailabilityToggle({ item, onToggle, onReset }) {
  const on = item.isAvailable !== false;
  const manual = item.availabilityMode === 'manual';
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  return (
    <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={`${on ? 'Available' : 'Unavailable'}: ${item.name}`}
        onClick={stop(() => onToggle(item))}
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 ${
          on ? 'bg-success-500' : 'bg-gray-300'
        }`}
      >
        <span
          className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
            on ? 'translate-x-5' : 'translate-x-0.5'
          }`}
        />
      </button>
      <span className={`text-[11px] font-medium ${manual ? 'text-warning-700' : 'text-gray-400'}`}>
        {manual ? 'Manual' : 'Auto'}
      </span>
      {manual && (
        <button
          type="button"
          onClick={stop(() => onReset(item))}
          className="rounded px-1 text-[11px] font-medium text-primary-600 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-500"
          title="Resume stock-based availability"
        >
          Reset
        </button>
      )}
    </div>
  );
}
