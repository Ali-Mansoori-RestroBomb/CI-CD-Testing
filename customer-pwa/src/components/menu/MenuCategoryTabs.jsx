import { ALL_CATEGORY, RECOMMENDED_CATEGORY } from '../../constants/menu.js';

const pillBase =
  'shrink-0 rounded-full px-4 py-2 text-sm font-medium transition-all duration-200 ease-out active:scale-95';

export default function MenuCategoryTabs({
  categoryKeys,
  activeCategory,
  onCategoryChange,
  hasRecommendations,
  vegFilter,
  onVegChange,
}) {
  const showDietChips = typeof onVegChange === 'function';
  const allSelected = activeCategory === ALL_CATEGORY && vegFilter === 'all';
  const jainSelected = vegFilter === 'jain';

  if (categoryKeys.length === 0 && !hasRecommendations && !showDietChips) return null;

  return (
    <div className="border-b border-gray-200 bg-white/95 px-4 py-3 backdrop-blur-sm">
      <div className="flex gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {showDietChips && (
          <>
            <button
              type="button"
              onClick={() => {
                onCategoryChange(ALL_CATEGORY);
                onVegChange('all');
              }}
              className={`${pillBase} ${
                allSelected
                  ? 'bg-primary-600 text-white shadow-md ring-2 ring-primary-400/30'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => {
                onCategoryChange(ALL_CATEGORY);
                onVegChange('jain');
              }}
              className={`${pillBase} ${
                jainSelected
                  ? 'bg-amber-600 text-white shadow-md ring-2 ring-amber-400/30'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Jain
            </button>
          </>
        )}
        {categoryKeys.length > 0 && !showDietChips && (
          <button
            type="button"
            onClick={() => onCategoryChange(ALL_CATEGORY)}
            className={`${pillBase} ${
              activeCategory === ALL_CATEGORY
                ? 'bg-primary-600 text-white shadow-md ring-2 ring-primary-400/30'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            All
          </button>
        )}
        {categoryKeys.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => onCategoryChange(cat)}
            className={`${pillBase} ${
              activeCategory === cat
                ? 'bg-primary-600 text-white shadow-md ring-2 ring-primary-400/30'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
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
                ? 'bg-primary-600 text-white shadow-md ring-2 ring-primary-400/30'
                : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            }`}
          >
            Recommended
          </button>
        )}
      </div>
    </div>
  );
}
