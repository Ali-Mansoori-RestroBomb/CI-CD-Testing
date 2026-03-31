/**
 * Full-screen welcome for returning customers (Brain identify + enriched profile).
 */
export default function ReturningCustomerView({
  greeting,
  subtext,
  lastOrderItems = [],
  preferredMood,
  restaurantName,
  showMoodShortcut,
  onReorderLast,
  onContinueMenu,
  onContinueWithMood,
}) {
  const title = (greeting || 'Welcome back!').trim();
  const line = (subtext || '').trim();
  const items = Array.isArray(lastOrderItems) ? lastOrderItems : [];
  const mood = (preferredMood || '').trim();

  return (
    <div className="fixed inset-0 z-[100] flex flex-col bg-gradient-to-b from-primary-50 via-white to-gray-50 safe-area-inset-top safe-area-inset-bottom">
      <div className="flex flex-1 flex-col px-5 pt-14 pb-8 max-w-lg mx-auto w-full">
        <p className="text-xs font-semibold uppercase tracking-wider text-primary-700">
          {restaurantName || 'RestroBomb'}
        </p>
        <h1 className="mt-2 text-2xl font-bold leading-tight text-gray-900 sm:text-3xl">{title}</h1>
        {line && <p className="mt-3 text-base text-gray-600 leading-relaxed">{line}</p>}

        {items.length > 0 && (
          <div className="mt-8 rounded-2xl border border-primary-100 bg-white p-4 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Last order</p>
            <ul className="mt-3 space-y-2">
              {items.map((row, idx) => {
                const id = row.id ?? row.menuItemId ?? idx;
                const name = row.name || 'Item';
                const q = row.qty ?? row.quantity ?? 1;
                return (
                  <li key={id} className="flex justify-between gap-3 text-sm text-gray-800">
                    <span className="min-w-0 truncate">{name}</span>
                    <span className="shrink-0 font-medium text-gray-600">×{q}</span>
                  </li>
                );
              })}
            </ul>
            <button
              type="button"
              onClick={onReorderLast}
              className="mt-4 w-full rounded-xl bg-primary-600 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-primary-700 active:scale-[0.99]"
            >
              Reorder the same
            </button>
          </div>
        )}

        {mood && showMoodShortcut && (
          <p className="mt-6 text-center text-sm text-gray-600">
            Last visit you were in the mood for{' '}
            <span className="font-semibold text-gray-900">{mood}</span>.
          </p>
        )}

        <div className="mt-auto flex flex-col gap-3 pt-8">
          {showMoodShortcut && mood && (
            <button
              type="button"
              onClick={onContinueWithMood}
              className="w-full rounded-xl border-2 border-primary-200 bg-primary-50 py-3 text-sm font-semibold text-primary-800 transition hover:bg-primary-100"
            >
              Continue with that mood
            </button>
          )}
          <button
            type="button"
            onClick={onContinueMenu}
            className="w-full rounded-xl border border-gray-200 bg-white py-3 text-sm font-semibold text-gray-800 shadow-sm transition hover:bg-gray-50"
          >
            Browse menu
          </button>
        </div>
      </div>
    </div>
  );
}
