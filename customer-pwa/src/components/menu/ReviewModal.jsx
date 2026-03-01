export default function ReviewModal({ dish, onClose }) {
  if (!dish) return null;
  const { item, summary } = dish;
  const snippets = summary?.snippets || [];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Dish reviews"
    >
      <div
        className="w-full max-w-md rounded-t-2xl bg-white shadow-xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="max-h-[70vh] overflow-y-auto p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-lg font-semibold text-gray-900">{item?.name} — Reviews</h3>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-gray-500 hover:bg-gray-100"
              aria-label="Close"
            >
              ×
            </button>
          </div>
          {snippets.length === 0 ? (
            <p className="text-sm text-gray-500">No reviews yet.</p>
          ) : (
            <ul className="space-y-3">
              {snippets.map((s, i) => (
                <li key={i} className="border-b border-gray-100 pb-3 last:border-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[20px] leading-none text-amber-500">{'★'.repeat(s.stars || 0)}</span>
                    <span className="text-[20px] leading-none text-gray-200">{'★'.repeat(5 - (s.stars || 0))}</span>
                    {s.verifiedOrder && (
                      <span className="text-xs text-green-600">Verified Order</span>
                    )}
                  </div>
                  {s.comment && <p className="mt-1.5 rounded-2xl bg-gray-50 px-3 py-2 text-sm text-gray-700">{s.comment}</p>}
                  {s.ownerReply && (
                    <p className="mt-1 text-sm italic text-gray-600">— Owner: {s.ownerReply}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
