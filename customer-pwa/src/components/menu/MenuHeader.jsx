/** Slim header for Menu tab only: restaurant name, table, search. No order/bill buttons (moved to Orders tab). */
export default function MenuHeader({
  restaurantName,
  tableNumber,
  welcomeBackName,
  restaurantRating,
  menuSearchQuery,
  onSearchChange,
  deliveryOnly = false,
}) {
  return (
    <header className="border-b border-gray-100 bg-white px-4 py-3 safe-area-inset-top">
      <div className="space-y-1">
        {welcomeBackName && (
          <p className="text-sm font-medium text-primary-600 transition-opacity duration-200">
            Welcome back, {welcomeBackName}
          </p>
        )}
        <h1 className="text-xl font-semibold text-gray-900">{restaurantName}</h1>
        <p className="text-sm text-gray-500">{deliveryOnly ? 'Delivery' : `Table ${tableNumber}`}</p>
        {restaurantRating?.reviewCount > 0 && (
          <p className="text-sm text-amber-600">
            ⭐ {restaurantRating.avgStars} ({restaurantRating.reviewCount} reviews)
          </p>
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
