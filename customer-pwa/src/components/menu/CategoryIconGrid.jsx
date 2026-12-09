import { useCallback } from 'react';
import { ALL_CATEGORY, RECOMMENDED_CATEGORY, getCafeCategoryDisplayLabel } from '../../constants/menu.js';
import { CategoryIcon, AllCategoriesIcon, ForYouIcon, iconKeyFor } from './categoryIcons.jsx';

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

/**
 * `icons` is settings.categoryIcons from the public menu: present (even `{}`)
 * only with flags.categoryIcons on, and its presence is what switches to the
 * new row — full names on up to two lines in same-size tiles, with drawn icons
 * (the owner's pick, else guessed from the name). Absent: the old row exactly.
 */
export default function CategoryIconGrid({ categoryKeys, activeCategory, onCategoryChange, segment, hasRecommendations, icons }) {
  const displayLabel = (cat) => (segment === 'cafe' ? getCafeCategoryDisplayLabel(cat) : cat);
  const handleClick = useCallback(
    (cat) => {
      onCategoryChange?.(cat);
      if (cat === ALL_CATEGORY) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (cat === RECOMMENDED_CATEGORY) return;
      // The menu scrolls to the category itself once it has re-rendered
      // (MenuTab handleCategoryChange). Scrolling here too would measure the
      // page as it was BEFORE the tap and fight that scroll.
      if (onCategoryChange) return;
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

  if (icons && typeof icons === 'object') {
    // Every tile is the same width and reserves two lines for its name, so a
    // one-word category and "Classic Fresh Juice" line up instead of the row
    // going ragged. A name longer than two lines ends in an ellipsis; the full
    // name is still the button's accessible name and its tooltip.
    const renderIconTab = (key, iconNode, label) => {
      const isActive = activeCategory === key;
      return (
        <button
          key={key}
          type="button"
          onClick={() => handleClick(key)}
          title={label}
          className={`flex w-[72px] shrink-0 flex-col items-center gap-1.5 rounded-2xl px-0.5 pb-1.5 pt-2 transition-colors duration-200 active:scale-95 ${
            isActive ? 'bg-primary-50 text-primary-800 ring-1 ring-primary-300' : 'text-gray-700 hover:bg-gray-50'
          }`}
          aria-pressed={isActive}
          aria-label={`Jump to ${label}`}
        >
          <span
            className={`flex h-11 w-11 items-center justify-center rounded-full ${
              isActive ? 'bg-primary-100 text-primary-600' : 'bg-gray-100 text-gray-600'
            }`}
          >
            {iconNode}
          </span>
          <span className="line-clamp-2 min-h-[2.5em] w-full break-words text-center text-[11px] font-medium leading-[1.25]">
            {label}
          </span>
        </button>
      );
    };
    return (
      <section className="border-b border-gray-100 bg-white px-3 py-3" aria-label="Quick categories">
        <div className="flex gap-1 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {renderIconTab(ALL_CATEGORY, <AllCategoriesIcon />, 'All')}
          {categoryKeys.map((cat) => renderIconTab(cat, <CategoryIcon icon={iconKeyFor(cat, icons)} />, displayLabel(cat)))}
          {hasRecommendations && renderIconTab(RECOMMENDED_CATEGORY, <ForYouIcon />, 'For you')}
        </div>
      </section>
    );
  }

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
