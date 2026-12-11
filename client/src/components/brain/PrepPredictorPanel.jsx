const SLOTS = ['Breakfast', 'Lunch', 'Evening', 'Dinner', 'Late Night'];

const CONFIDENCE_COLORS = {
  high: 'text-green-600',
  medium: 'text-amber-600',
  low: 'text-gray-400',
};

export default function PrepPredictorPanel({ data, refetch }) {
  const pred = data;

  if (!pred || !pred.predictions) {
    return (
      <div className="py-12 text-center text-sm text-gray-400">
        Prep predictor unavailable. Not enough order history yet.
      </div>
    );
  }

  const activeSlots = SLOTS.filter((s) => pred.predictions?.[s]?.length > 0);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div>
          <p className="text-sm text-gray-500">
            {pred.weekday || 'Today'}
            {pred.summary?.data_weeks && ` · Based on last ${pred.summary.data_weeks} weeks`}
            {pred.summary?.buffer_pct != null && ` · +${pred.summary.buffer_pct}% buffer`}
          </p>
        </div>
        <button
          type="button"
          onClick={refetch}
          className="rounded-lg border border-violet-200 px-3 py-1.5 text-sm text-violet-700 hover:bg-violet-50"
        >
          Refresh
        </button>
      </div>

      {/* Confidence legend */}
      <div className="mb-4 flex gap-4 text-sm text-gray-500 flex-wrap">
        <span className="flex items-center gap-1">
          <span className="text-green-600">●</span> High confidence
        </span>
        <span className="flex items-center gap-1">
          <span className="text-amber-600">◐</span> Medium
        </span>
        <span className="flex items-center gap-1">
          <span className="text-gray-400">○</span> Low
        </span>
      </div>

      {activeSlots.length === 0 ? (
        <div className="py-12 text-center text-sm text-gray-400">
          Not enough order history yet. Check back after more served or delivered orders.
        </div>
      ) : (
        <div className="space-y-4">
          {activeSlots.map((slot) => (
            <div key={slot} className="overflow-hidden rounded-2xl border border-gray-100 bg-white">
              <div className="border-b border-gray-100 bg-gray-50 px-4 py-2.5">
                <p className="text-sm font-semibold text-gray-700">{slot}</p>
              </div>
              <div className="divide-y divide-gray-50">
                {pred.predictions[slot].map((item, i) => (
                  <div key={i} className="flex items-center justify-between px-4 py-2.5">
                    <p className="text-sm text-gray-800">{item.name}</p>
                    <div className="flex items-center gap-3">
                      <span className={`text-xs ${CONFIDENCE_COLORS[item.confidence] || 'text-gray-400'}`}>
                        {item.confidence === 'high' ? '●' : item.confidence === 'medium' ? '◐' : '○'}
                      </span>
                      <span className="w-8 text-right text-base font-bold text-gray-900">
                        {item.predicted_qty}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
