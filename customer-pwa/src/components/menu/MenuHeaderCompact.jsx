import { ALL_CATEGORY, RECOMMENDED_CATEGORY } from '../../constants/menu.js';

/**
 * Compact sticky bar when scrolled: search, then Veg/All switch + chips (All, Jain, categories, Recommended).
 */
export default function MenuHeaderCompact({
  restaurantName,
  menuSearchQuery,
  onSearchChange,
  vegFilter,
  onVegChange,
  categoryKeys,
  activeCategory,
  onCategoryChange,
  hasRecommendations,
}) {
  const isVegOnly = vegFilter === 'veg' || vegFilter === 'jain' || vegFilter === 'vegan';
  const allSelected = activeCategory === ALL_CATEGORY && vegFilter === 'all';
  const jainSelected = vegFilter === 'jain';
  const pillBase =
    'shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-200 ease-out active:scale-95';

  return (
    <div className="border-b border-gray-100 bg-white px-3 py-2 shadow-sm safe-area-inset-top">
      <div className="flex items-center gap-2">
        <input
          type="search"
          placeholder="Search menu"
          value={menuSearchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 placeholder-gray-500 focus:border-primary-400 focus:bg-white focus:outline-none focus:ring-1 focus:ring-primary-500/20"
          aria-label="Search menu"
        />
        {restaurantName && (
          <span className="hidden shrink-0 truncate text-sm font-medium text-gray-700 sm:block sm:max-w-[8rem]">
            {restaurantName}
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div className="flex shrink-0 gap-1 rounded-full border border-gray-200 p-0.5">
          <button
            type="button"
            onClick={() => onVegChange('veg')}
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition-all duration-200 ${
              isVegOnly ? 'bg-green-600 text-white' : 'bg-transparent text-gray-600'
            }`}
          >
            Veg
          </button>
          <button
            type="button"
            onClick={() => onVegChange('all')}
            className={`rounded-full px-2.5 py-1 text-xs font-medium transition-all duration-200 ${
              !isVegOnly ? 'bg-primary-600 text-white' : 'bg-transparent text-gray-600'
            }`}
          >
            All
          </button>
        </div>
        <div className="flex shrink-0 gap-1.5 border-l border-gray-200 pl-2">
          <button
            type="button"
            onClick={() => {
              onCategoryChange(ALL_CATEGORY);
              onVegChange('all');
            }}
            className={`${pillBase} ${allSelected ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'}`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => {
              onCategoryChange(ALL_CATEGORY);
              onVegChange('jain');
            }}
            className={`${pillBase} ${jainSelected ? 'bg-amber-600 text-white' : 'bg-gray-100 text-gray-700'}`}
          >
            Jain
          </button>
          {categoryKeys.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => onCategoryChange(cat)}
              className={`${pillBase} ${
                activeCategory === cat ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700'
              }`}
            >
              {cat}
            </button>
          ))}
          {hasRecommendations && (
            <button
              type="button"
              onClick={() => onCategoryChange(RECOMMENDED_CATEGORY)}
              className={`${pillBase} ${
                activeCategory === RECOMMENDED_CATEGORY
                  ? 'bg-primary-600 text-white'
                  : 'bg-gray-100 text-gray-700'
              }`}
            >
              Recommended
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
