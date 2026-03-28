const IMG_SIZE = 'h-16 w-16';

function AddStepper({ qty, onAdd, onRemove }) {
  if (qty === 0) {
    return (
      <button
        type="button"
        onClick={onAdd}
        className="rounded-lg border border-primary-600 px-4 py-1.5 text-sm font-semibold text-primary-600 transition active:scale-95"
      >
        ADD
      </button>
    );
  }
  return (
    <div className="flex items-center gap-0 overflow-hidden rounded-lg border border-primary-600">
      <button
        type="button"
        onClick={onRemove}
        className="px-2.5 py-1.5 text-sm font-bold text-primary-600 transition active:bg-primary-50"
        aria-label="Remove one"
      >
        –
      </button>
      <span className="min-w-[24px] text-center text-sm font-bold text-primary-700">{qty}</span>
      <button
        type="button"
        onClick={onAdd}
        className="px-2.5 py-1.5 text-sm font-bold text-primary-600 transition active:bg-primary-50"
        aria-label="Add one"
      >
        +
      </button>
    </div>
  );
}

export default function QsrItemCard({
  item,
  effectivePrice,
  cartQty = 0,
  isBestseller = false,
  onAddToCart,
  onViewDetail,
  avgRating,
}) {
  const unavailable = item.isAvailable === false;
  const hasVariants = item.priceVariants?.length > 1 || item.modifierGroups?.length > 0;

  const handleAdd = (e) => {
    e.stopPropagation();
    if (hasVariants) {
      onViewDetail?.(item);
      return;
    }
    onAddToCart?.(item, 1, effectivePrice);
  };

  const handleRemove = (e) => {
    e.stopPropagation();
    onAddToCart?.(item, -1, effectivePrice);
  };

  const handleCardTap = () => {
    onViewDetail?.(item);
  };

  return (
    <div
      className={`flex gap-3 rounded-xl border border-gray-100 bg-white p-3 shadow-sm transition active:scale-[0.99] ${unavailable ? 'opacity-50' : ''}`}
      onClick={unavailable ? undefined : handleCardTap}
      role={unavailable ? undefined : 'button'}
      tabIndex={unavailable ? undefined : 0}
    >
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt={item.name}
          className={`${IMG_SIZE} shrink-0 rounded-lg object-cover`}
          loading="lazy"
        />
      ) : (
        <div className={`${IMG_SIZE} flex shrink-0 items-center justify-center rounded-lg bg-gray-100`}>
          <span className={`text-xl ${item.isVeg === false ? 'text-red-500' : 'text-green-500'}`}>
            {item.isVeg === false ? '🔴' : '🟢'}
          </span>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col justify-between">
        <div>
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-block h-2.5 w-2.5 shrink-0 rounded-sm border ${item.isVeg === false ? 'border-red-500 bg-red-500' : 'border-green-600 bg-green-600'}`}
            />
            {isBestseller && (
              <span className="text-xs" aria-label="Bestseller">
                🔥
              </span>
            )}
            <span className="truncate text-sm font-semibold text-gray-900">{item.name}</span>
          </div>
          {item.description && (
            <p className="mt-0.5 truncate text-xs text-gray-500">{item.description}</p>
          )}
        </div>
        <div className="mt-1.5 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-sm font-bold text-gray-900">
              {hasVariants && effectivePrice ? 'from ' : ''}₹{effectivePrice ?? item.price}
            </span>
            {avgRating != null && (
              <span className="text-xs text-gray-400">★{Number(avgRating).toFixed(1)}</span>
            )}
          </div>
          {unavailable ? (
            <span className="text-xs text-gray-400">Unavailable</span>
          ) : (
            <div onClick={(e) => e.stopPropagation()}>
              <AddStepper qty={cartQty} onAdd={handleAdd} onRemove={handleRemove} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
