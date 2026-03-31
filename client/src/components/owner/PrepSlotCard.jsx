const CONFIDENCE_COLORS = {
  high: 'text-green-600',
  medium: 'text-amber-600',
  low: 'text-gray-400',
};

export default function PrepSlotCard({ slot, items }) {
  if (!items?.length) return null;
  return (
    <div className="bg-white border border-gray-100 rounded-2xl overflow-hidden">
      <div className="px-4 py-2.5 bg-gray-50 border-b border-gray-100">
        <p className="font-semibold text-sm text-gray-700">{slot}</p>
      </div>
      <div className="divide-y divide-gray-50">
        {items.map((item, i) => (
          <div key={i} className="flex items-center justify-between px-4 py-2.5">
            <p className="text-sm text-gray-800">{item.name}</p>
            <div className="flex items-center gap-3">
              <span className={`text-xs ${CONFIDENCE_COLORS[item.confidence] || 'text-gray-400'}`}>
                {item.confidence === 'high' ? '●' : item.confidence === 'medium' ? '◐' : '○'}
              </span>
              <span className="text-base font-bold text-gray-900 w-8 text-right">{item.predicted_qty}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
