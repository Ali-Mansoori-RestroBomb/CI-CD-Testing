import { useState } from 'react';

export default function GuidedProductCard({ item, onAdd, onDetailOpen }) {
  const [adding, setAdding] = useState(false);

  const hasVariants = item.priceVariants && item.priceVariants.length > 0;

  const handleAdd = () => {
    if (hasVariants) {
      onDetailOpen?.(item);
      return;
    }
    setAdding(true);
    onAdd(item);
    setTimeout(() => setAdding(false), 400);
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt={item.name}
          className="h-28 w-full object-cover"
          loading="lazy"
        />
      ) : (
        <div className="flex h-28 w-full items-center justify-center bg-gray-100 text-3xl">
          {item.isVeg ? '🟢' : '🔴'}
        </div>
      )}
      <div className="flex flex-1 flex-col justify-between p-3">
        <div>
          <div className="flex items-center gap-1.5">
            <span
              className={`inline-block h-3 w-3 rounded-sm border ${
                item.isVeg ? 'border-green-600 bg-green-600' : 'border-red-600 bg-red-600'
              }`}
              style={{ clipPath: item.isVeg ? 'circle(40%)' : 'none' }}
            />
            <p className="line-clamp-2 text-sm font-semibold text-gray-800">{item.name}</p>
          </div>
          <p className="mt-1 text-sm font-bold text-gray-900">
            {hasVariants ? `From ₹${item.price}` : `₹${item.price}`}
          </p>
        </div>
        <button
          type="button"
          onClick={handleAdd}
          disabled={adding}
          className={`mt-2 w-full rounded-lg py-2 text-sm font-bold transition ${
            adding
              ? 'bg-green-100 text-green-700'
              : 'bg-primary-600 text-white hover:bg-primary-700 active:scale-95'
          }`}
        >
          {adding ? 'Added!' : hasVariants ? 'SELECT' : 'ADD'}
        </button>
      </div>
    </div>
  );
}
