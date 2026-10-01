import MenuItemCard from './MenuItemCard.jsx';

export default function CategorySection({ category, items, collapsed, onToggleCollapse, cardProps }) {
  return (
    <section className="mb-6">
      <button
        type="button"
        onClick={() => onToggleCollapse(category)}
        aria-expanded={!collapsed}
        className="sticky top-0 z-10 mb-3 flex w-full items-center gap-2 border-b border-gray-200 bg-white/95 py-2 text-left backdrop-blur focus:outline-none focus:ring-2 focus:ring-primary-500"
      >
        <svg className={`h-4 w-4 text-gray-500 motion-safe:transition-transform ${collapsed ? '' : 'rotate-90'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
        </svg>
        <h2 className="min-w-0 break-words text-base font-semibold text-gray-900">{category || 'Uncategorised'}</h2>
        <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{items.length}</span>
      </button>
      {!collapsed && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {items.map((item) => (
            <MenuItemCard key={item._id} item={item} {...cardProps} />
          ))}
        </div>
      )}
    </section>
  );
}
