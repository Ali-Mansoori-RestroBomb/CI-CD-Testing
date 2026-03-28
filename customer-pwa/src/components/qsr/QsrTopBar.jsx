export default function QsrTopBar({
  restaurantName,
  backLabel,
  onBack,
  orderCount = 0,
  onBellClick,
}) {
  const showBack = !!backLabel && !!onBack;

  return (
    <div className="flex h-12 items-center justify-between bg-white px-4">
      <div className="flex min-w-0 items-center gap-2">
        {showBack ? (
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 text-gray-700 transition active:scale-95"
            aria-label="Go back"
          >
            <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            <span className="truncate text-base font-semibold">{backLabel}</span>
          </button>
        ) : (
          <h1 className="truncate text-base font-semibold text-gray-900">
            {restaurantName}
          </h1>
        )}
      </div>
      <button
        type="button"
        onClick={onBellClick}
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-gray-600 transition hover:bg-gray-100"
        aria-label={orderCount > 0 ? `${orderCount} active orders` : 'Order status'}
      >
        <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
          />
        </svg>
        {orderCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 w-4 animate-scale-in items-center justify-center rounded-full bg-primary-600 text-[10px] font-bold text-white">
            {orderCount}
          </span>
        )}
      </button>
    </div>
  );
}
