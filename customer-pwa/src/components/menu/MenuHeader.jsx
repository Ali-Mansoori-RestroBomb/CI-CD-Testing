/** Slim header for Menu tab only: restaurant name + table on one line, reviews + veg switch, search. */
export default function MenuHeader({
  restaurantName,
  tableNumber,
  welcomeBackName,
  restaurantRating,
  menuSearchQuery,
  onSearchChange,
  vegFilter,
  onVegChange,
  deliveryOnly = false,
}) {
  const isVegOnly = vegFilter === 'veg' || vegFilter === 'jain' || vegFilter === 'vegan';
  const setVeg = () => onVegChange?.('veg');
  const setAll = () => onVegChange?.('all');

  return (
    <header className="border-b border-gray-100 bg-white px-4 py-3 safe-area-inset-top">
      {welcomeBackName && (
        <p className="mb-1 text-sm font-medium text-primary-600 transition-opacity duration-200">
          Welcome back, {welcomeBackName}
        </p>
      )}
      <div className="flex items-center justify-between gap-3">
        <h1 className="min-w-0 flex-1 truncate text-xl font-semibold text-gray-900">
          {restaurantName}
        </h1>
        <span className="shrink-0 text-sm text-gray-500">
          {deliveryOnly ? 'Delivery' : `Table ${tableNumber}`}
        </span>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          {restaurantRating?.reviewCount > 0 && (
            <p className="text-sm text-amber-600">
              ⭐ {restaurantRating.avgStars} ({restaurantRating.reviewCount} reviews)
            </p>
          )}
        </div>
        {onVegChange && (
          <div className="flex shrink-0 gap-1 rounded-full border border-gray-200 p-0.5">
            <button
              type="button"
              onClick={setVeg}
              className={`rounded-full px-3 py-1.5 text-sm font-medium transition-all duration-200 active:scale-95 ${
                isVegOnly ? 'bg-green-600 text-white' : 'bg-transparent text-gray-600 hover:bg-gray-100'
              }`}
            >
              Veg
            </button>
            <button
              type="button"
              onClick={setAll}
              className={`rounded-full px-3 py-1.5 text-sm font-medium transition-all duration-200 active:scale-95 ${
                !isVegOnly ? 'bg-primary-600 text-white' : 'bg-transparent text-gray-600 hover:bg-gray-100'
              }`}
            >
              All
            </button>
          </div>
        )}
      </div>
      <div className="mt-3">
        <input
          type="search"
          placeholder="Search menu"
          value={menuSearchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          className="w-full rounded-xl border border-gray-200 bg-gray-50 px-4 py-2.5 text-sm text-gray-900 placeholder-gray-500 transition-shadow duration-200 focus:border-primary-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-primary-500/20"
          aria-label="Search menu"
        />
      </div>
    </header>
  );
}
