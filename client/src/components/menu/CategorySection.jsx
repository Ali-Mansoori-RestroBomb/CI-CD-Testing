import { useState } from 'react';
import MenuItemCard from './MenuItemCard.jsx';
import CategoryIconPicker from './CategoryIconPicker.jsx';
import { CategoryIcon, iconKeyFor } from './categoryIcons.jsx';

/**
 * `iconProps` ({ icons, onPick }) is passed only when the store has
 * flags.categoryIcons: it adds a button beside the heading that shows the icon
 * this category gets in the customer app and lets the owner change it. Without
 * it the heading is exactly what it was.
 */
export default function CategorySection({ category, items, collapsed, onToggleCollapse, cardProps, iconProps }) {
  const [picking, setPicking] = useState(false);
  const name = category || 'Uncategorised';
  const canPickIcon = Boolean(iconProps && category);

  return (
    <section className="mb-6">
      <div className="sticky top-0 z-10 mb-3 flex items-center gap-2 border-b border-gray-200 bg-white/95 backdrop-blur">
        <button
          type="button"
          onClick={() => onToggleCollapse(category)}
          aria-expanded={!collapsed}
          className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left focus:outline-none focus:ring-2 focus:ring-primary-500"
        >
          <svg className={`h-4 w-4 shrink-0 text-gray-500 motion-safe:transition-transform ${collapsed ? '' : 'rotate-90'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
          </svg>
          <h2 className="min-w-0 break-words text-base font-semibold text-gray-900">{name}</h2>
          <span className="shrink-0 rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-600">{items.length}</span>
        </button>
        {canPickIcon && (
          <button
            type="button"
            onClick={() => setPicking(true)}
            aria-label={`Change icon for ${category}`}
            title="Icon in the customer app"
            className="flex shrink-0 items-center gap-1.5 rounded-full border border-gray-200 py-1 pl-1 pr-2.5 text-xs font-medium text-gray-600 hover:bg-gray-50"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-full bg-gray-100 text-gray-700">
              <CategoryIcon icon={iconKeyFor(category, iconProps.icons)} className="h-4 w-4" />
            </span>
            Icon
          </button>
        )}
      </div>
      {picking && canPickIcon && (
        <CategoryIconPicker
          category={category}
          current={iconProps.icons?.[category] || null}
          onPick={iconProps.onPick}
          onClose={() => setPicking(false)}
        />
      )}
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
