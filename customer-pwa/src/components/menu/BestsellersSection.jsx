export default function BestsellersSection({ bestsellers = [], onAddToCart, getEffectivePrice }) {
  if (!bestsellers?.length) return null;

  const priceFor = (item) => (typeof getEffectivePrice === 'function' ? getEffectivePrice(item) : item?.price ?? 0);

  return (
    <section className="mb-4 px-4">
      <h2 className="mb-1 text-lg font-semibold text-gray-900">
        🔥 Popular right now
      </h2>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {bestsellers.map((item) => (
          <div
            key={item.menuItemId ?? item._id}
            className="flex shrink-0 flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm"
          >
            {item.imageUrl && (
              <img
                src={item.imageUrl}
                alt=""
                className="mb-2 h-16 w-16 rounded-lg object-cover"
              />
            )}
            <div className="flex items-start justify-between gap-1">
              <span className="min-w-0 flex-1 font-medium text-gray-900 truncate">{item.name}</span>
              {item.orderCount != null && item.orderCount > 0 && (
                <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">
                  {item.orderCount}x today
                </span>
              )}
            </div>
            <span className="text-sm text-gray-600">₹{priceFor(item)}</span>
            <button
              type="button"
              onClick={() => onAddToCart({ _id: item.menuItemId ?? item._id, name: item.name, price: priceFor(item) }, 1)}
              className="mt-2 rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white transition-transform duration-200 ease-out hover:bg-primary-700 active:scale-95"
            >
              Add
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}
