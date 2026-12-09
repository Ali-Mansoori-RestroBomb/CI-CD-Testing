export default function SuggestionsView({
  restaurantName,
  suggestions,
  onAddToCart,
  onSeeFullMenu,
  onAskMore,
  moodDisplayText,
  error,
}) {
  return (
    <div className="min-h-screen bg-gray-50 pb-28">
      <header className="sticky top-0 z-10 border-b border-gray-200 bg-white px-4 py-3">
        <h1 className="text-xl font-semibold text-gray-900">{restaurantName}</h1>
        <p className="text-sm text-gray-500">Picked for you</p>
      </header>
      <main className="mx-auto max-w-2xl p-4">
        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}
        {suggestions.length === 0 ? (
          <p className="text-gray-500">No suggestions. Try the full menu.</p>
        ) : (
          <div className="space-y-3">
            {suggestions.map((s) => (
              <div
                key={s.menuItemId}
                className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
              >
                <div className="flex justify-between gap-3">
                  {s.imageUrl && (
                    <img
                      src={s.imageUrl}
                      alt=""
                      className="h-16 w-16 shrink-0 rounded-lg object-cover"
                    />
                  )}
                  <div className="min-w-0 flex-1">
                    <span className="font-medium text-gray-900">{s.name}</span>
                    {s.reason && <p className="mt-1 text-sm text-gray-600">{s.reason}</p>}
                    <p className="mt-1 text-gray-700">₹{s.price}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onAddToCart({ _id: s.menuItemId, name: s.name, price: s.price }, 1)
                    }
                    className="shrink-0 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white"
                  >
                    Add to cart
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {typeof onAskMore === 'function' && (
          <button
            type="button"
            onClick={() => onAskMore(moodDisplayText ?? '')}
            className="mt-4 w-full rounded-lg border border-primary-600 bg-white py-3 text-sm font-medium text-primary-600"
          >
            Ask for more ideas
          </button>
        )}
        <button
          type="button"
          onClick={onSeeFullMenu}
          className="mt-4 w-full rounded-lg border border-gray-300 bg-white py-3 text-sm font-medium text-gray-700"
        >
          See full menu
        </button>
      </main>
    </div>
  );
}
