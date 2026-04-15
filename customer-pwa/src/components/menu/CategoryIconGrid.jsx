import { useCallback } from 'react';
import { ALL_CATEGORY, RECOMMENDED_CATEGORY, getCafeCategoryDisplayLabel } from '../../constants/menu.js';

const CATEGORY_EMOJI_MAP = {
  starters: '🥘',
  starter: '🥘',
  mains: '🍛',
  main: '🍛',
  'main course': '🍛',
  biryani: '🍚',
  drinks: '🥤',
  beverages: '🥤',
  desserts: '🍰',
  dessert: '🍰',
  breads: '🍞',
  bread: '🍞',
  chinese: '🥡',
  pizza: '🍕',
  soup: '🍲',
  soups: '🍲',
  salad: '🥗',
  salads: '🥗',
};

function getEmojiForCategory(categoryName) {
  if (!categoryName || typeof categoryName !== 'string') return '🍽';
  const key = categoryName.trim().toLowerCase();
  for (const [k, emoji] of Object.entries(CATEGORY_EMOJI_MAP)) {
    if (key.includes(k) || key === k) return emoji;
  }
  return '🍽';
}

export default function CategoryIconGrid({ categoryKeys, activeCategory, onCategoryChange, segment, hasRecommendations }) {
  const displayLabel = (cat) => (segment === 'cafe' ? getCafeCategoryDisplayLabel(cat) : cat);
  const handleClick = useCallback(
    (cat) => {
      onCategoryChange?.(cat);
      if (cat === ALL_CATEGORY) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (cat === RECOMMENDED_CATEGORY) return;
      const id = `section-${cat.replace(/\s+/g, '-')}`;
      const el = document.getElementById(id);
      if (!el) return;
      const stickyHeight = document.querySelector('[data-sticky-header]')?.offsetHeight || 120;
      const top = el.getBoundingClientRect().top + window.scrollY - stickyHeight - 8;
      window.scrollTo({ top, behavior: 'smooth' });
    },
    [onCategoryChange]
  );

  if (!categoryKeys?.length) return null;

  const renderTab = (key, emoji, label) => {
    const isActive = activeCategory === key;
    return (
      <button
        key={key}
        type="button"
        onClick={() => handleClick(key)}
        className={`flex shrink-0 flex-col items-center gap-1 rounded-xl border px-3 py-2.5 transition-all duration-200 active:scale-95 ${
          isActive
            ? 'border-primary-500 bg-primary-50 text-primary-800 ring-1 ring-primary-200'
            : 'border-gray-200 bg-gray-50 text-gray-700 hover:border-gray-300 hover:bg-gray-100'
        }`}
        aria-pressed={isActive}
        aria-label={`Jump to ${label}`}
      >
        <span className="text-xl leading-none" aria-hidden>
          {emoji}
        </span>
        <span className="max-w-[4.5rem] truncate text-xs font-medium">{label}</span>
      </button>
    );
  };

  return (
    <section className="border-b border-gray-100 bg-white px-4 py-3" aria-label="Quick categories">
      <div className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {renderTab(ALL_CATEGORY, '🍽', 'All')}
        {categoryKeys.map((cat) => renderTab(cat, getEmojiForCategory(cat), displayLabel(cat)))}
        {hasRecommendations && renderTab(RECOMMENDED_CATEGORY, '✨', 'For you')}
      </div>
    </section>
  );
}
