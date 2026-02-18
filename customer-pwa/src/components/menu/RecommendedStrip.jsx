export default function RecommendedStrip({ title, subtitle, items, onAddToCart }) {
  if (!items?.length) return null;

  return (
    <section className="mb-5 px-4">
      <h2 className="mb-1 text-lg font-semibold text-gray-900">{title}</h2>
      {subtitle && <p className="mb-3 text-sm text-gray-500">{subtitle}</p>}
      <div className="flex gap-3 overflow-x-auto pb-2">
        {items.map((item) => (
          <div
            key={item._id}
            className="flex shrink-0 flex-col rounded-xl border border-gray-200 bg-white p-3 shadow-sm"
          >
            {item.imageUrl && (
              <img
                src={item.imageUrl}
                alt=""
                className="mb-2 h-16 w-16 rounded-lg object-cover"
              />
            )}
            <span className="font-medium text-gray-900">{item.name}</span>
            <span className="text-sm text-gray-600">₹{item.price}</span>
            <button
              type="button"
              onClick={() => onAddToCart({ _id: item._id, name: item.name, price: item.price }, 1)}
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
