import { useState } from 'react';

export default function CinematicSuggestionsView({
  restaurantName,
  suggestions,
  onAddToCart,
  onSeeFullMenu,
  onAskMore,
  moodDisplayText,
  error,
}) {
  const [added, setAdded] = useState(new Set());

  const handleAdd = (s) => {
    const id = s.menuItemId;
    if (added.has(id)) return;
    onAddToCart({ _id: s.menuItemId, name: s.name, price: s.price }, 1);
    setAdded((prev) => new Set([...prev, id]));
  };

  return (
    <div className="cinematic-enter fixed inset-0 z-50 flex flex-col bg-white">
      {/* Progress dots */}
      <div className="flex justify-center gap-2 pt-10">
        <span className="h-2.5 w-2.5 rounded-full bg-gray-200" />
        <span className="h-2.5 w-2.5 rounded-full bg-gray-200" />
        <span className="h-2.5 w-2.5 rounded-full bg-primary-600" aria-label="Step 3 of 3" />
      </div>

      {/* Header */}
      <div className="px-6 pb-5 pt-8">
        <h1 className="text-4xl font-bold leading-tight text-gray-900">
          {moodDisplayText ? `Perfect for ${moodDisplayText}` : 'Picked for you'}
        </h1>
        {restaurantName && <p className="mt-1 text-base text-gray-500">{restaurantName}</p>}
      </div>

      {error && (
        <div className="mx-4 mb-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Horizontal story-card strip */}
      <div className="flex-1 overflow-y-auto">
        {suggestions.length === 0 ? (
          <p className="px-6 py-4 text-gray-500">No suggestions found. Try the full menu.</p>
        ) : (
          <div
            className="flex gap-4 overflow-x-auto px-4 py-2 pb-6"
            style={{ scrollbarWidth: 'none', WebkitOverflowScrolling: 'touch' }}
          >
            {suggestions.map((s) => {
              const isAdded = added.has(s.menuItemId);
              return (
                <button
                  key={s.menuItemId}
                  type="button"
                  onClick={() => handleAdd(s)}
                  className={`relative flex-shrink-0 w-40 rounded-2xl overflow-hidden shadow-sm border-2 transition-transform duration-200 active:scale-95 ${
                    isAdded ? 'border-primary-600 scale-95' : 'border-gray-100'
                  }`}
                >
                  {/* Image / placeholder */}
                  {s.imageUrl ? (
                    <img
                      src={s.imageUrl}
                      alt={s.name}
                      className="h-48 w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-48 w-full items-center justify-center bg-gradient-to-b from-primary-100 to-primary-50">
                      <span className="text-5xl">🍽️</span>
                    </div>
                  )}

                  {/* Info */}
                  <div className="bg-white p-3 text-left">
                    <p className="text-sm font-semibold leading-tight text-gray-900">{s.name}</p>
                    {s.reason && (
                      <p className="mt-1 line-clamp-2 text-xs italic leading-snug text-gray-500">
                        {s.reason}
                      </p>
                    )}
                    <p className="mt-1.5 text-sm font-semibold text-primary-600">₹{s.price}</p>
                  </div>

                  {/* Tap overlay */}
                  {!isAdded && (
                    <div className="absolute inset-0 flex items-center justify-center bg-black/10">
                      <span className="rounded-full bg-white/90 px-3 py-1 text-xs font-semibold text-gray-800 shadow">
                        tap to add
                      </span>
                    </div>
                  )}
                  {isAdded && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-primary-600/90">
                      <span className="check-pop text-3xl font-bold text-white">✓</span>
                      <span className="mt-1 text-xs font-semibold text-white">Added!</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* CTAs */}
      <div className="space-y-3 px-4 pb-14 pt-3">
        {typeof onAskMore === 'function' && (
          <button
            type="button"
            onClick={() => onAskMore(moodDisplayText ?? '')}
            className="w-full rounded-2xl border-2 border-primary-600 py-4 text-sm font-bold text-primary-600"
          >
            Ask for more ideas
          </button>
        )}
        <button
          type="button"
          onClick={onSeeFullMenu}
          className="w-full rounded-2xl bg-gray-900 py-4 text-sm font-bold text-white"
        >
          See full menu →
        </button>
      </div>
    </div>
  );
}
