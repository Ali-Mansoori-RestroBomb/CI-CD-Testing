/**
 * Menu-category icons for the customer app's category row (flags.categoryIcons).
 *
 * ONE COPY PER APP, KEPT IDENTICAL: this file and
 * client/src/components/menu/categoryIcons.jsx. The server's list of keys
 * (server/src/utils/categoryIcons.js) is the source of truth, and
 * server/src/utils/categoryIcons.test.js fails if either app draws a different
 * set. Change all three together.
 *
 * Drawings are line art on a 24x24 grid, stroked in currentColor, so a tile's
 * text colour colours its icon. Each entry starts on its own line as
 * `  key: (` — the server test reads the keys from that shape.
 */

const DRAWINGS = {
  plate: (
    <>
      <circle cx="12" cy="13" r="6" />
      <circle cx="12" cy="13" r="3" />
      <path d="M2.5 4v4.5a1.5 1.5 0 0 0 3 0V4M4 10v10M21.5 4c-1.5 1-2 3-2 6h2v10" />
    </>
  ),
  thali: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="8.5" cy="9.5" r="2" />
      <circle cx="15.5" cy="9.5" r="2" />
      <circle cx="12" cy="15.5" r="2.5" />
    </>
  ),
  coffee: (
    <path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M4 21h14M8 3.5c0 1 1 1.5 1 2.5M12 3.5c0 1 1 1.5 1 2.5" />
  ),
  tea: (
    <path d="M6.5 8h11l-1.3 11.2a2 2 0 0 1-2 1.8H9.8a2 2 0 0 1-2-1.8zM7.2 12h9.6M10 2.5c0 1 1 1.5 1 2.5M14 2.5c0 1 1 1.5 1 2.5" />
  ),
  juice: (
    <path d="M7 7h10l-1.2 13a1.5 1.5 0 0 1-1.5 1.4H9.7A1.5 1.5 0 0 1 8.2 20zM7.5 11h9M13 7l2-5h3" />
  ),
  shake: (
    <path d="M6.5 9a5.5 5.5 0 0 1 11 0M5 9h14M6.5 9l1.3 11.2a1.5 1.5 0 0 0 1.5 1.3h5.4a1.5 1.5 0 0 0 1.5-1.3L17.5 9M13.5 4l2-2.5" />
  ),
  mocktail: (
    <path d="M4 4h16l-8 9zM12 13v7M8 20h8M15 4l2.5-2.5M7 7h10" />
  ),
  cold: (
    <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 6l2.5-1.5M9.5 19.5 12 18l2.5 1.5" />
  ),
  icecream: (
    <path d="M8 11l4 10 4-10M6.5 11h11M7 11a5 5 0 0 1 10 0" />
  ),
  cake: (
    <path d="M4 20h16v-7a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1zM4 16c2 0 2-1.5 4-1.5s2 1.5 4 1.5 2-1.5 4-1.5 2 1.5 4 1.5M12 12V8M12 5.5c-.8-.8-.8-2 0-3 .8 1 .8 2.2 0 3z" />
  ),
  pastry: (
    <path d="M6 12h12l-1.5 8h-9zM5.5 12a3 3 0 0 1 2-5 4.5 4.5 0 0 1 9 0 3 3 0 0 1 2 5zM10 12l.5 8M14 12l-.5 8" />
  ),
  breakfast: (
    <>
      <path d="M3.2 13.6c-.6-3.6 2.2-6.9 5.9-7.5 2.4-2.4 6.6-2.3 8.8.4 2.6 1.5 3.4 4.8 1.9 7.3-1 3-4.4 4.7-7.5 4.1-2.6 1.4-6 .8-7.8-1.4-.7-.8-1.2-1.8-1.3-2.9z" />
      <circle cx="10.6" cy="11.6" r="2.7" />
    </>
  ),
  bread: (
    <path d="M6 20v-8.5A4 4 0 0 1 8 4h8a4 4 0 0 1 2 7.5V20zM9.5 8l1.5 2M13 8l1.5 2" />
  ),
  sandwich: (
    <path d="M4 17 12 5l8 12zM3 20h18M6 14h12" />
  ),
  burger: (
    <path d="M4 11a8 6 0 0 1 16 0zM3.5 14c1.5 0 1.5-1 3-1s1.5 1 3 1 1.5-1 3-1 1.5 1 3 1 1.5-1 3-1 1.5 1 2 1M4.5 17h15v1a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" />
  ),
  pizza: (
    <>
      <path d="M12 21 3.5 6.5a14 14 0 0 1 17 0zM5.2 9.3a11 11 0 0 1 13.6 0" />
      <circle cx="10" cy="12" r="1.2" />
      <circle cx="13.6" cy="14.6" r="1.2" />
    </>
  ),
  pasta: (
    <path d="M3 12h18a9 7.5 0 0 1-18 0zM8 12c0-2 2-2 2-4s-2-2-2-4M13 12c0-2 2-2 2-4s-2-2-2-4" />
  ),
  noodles: (
    <path d="M3 12h18a9 7.5 0 0 1-18 0zM13 10l7-7M15.5 11l6-6M7 12V9M10 12V8" />
  ),
  dumpling: (
    <path d="M4 15a8 8 0 0 1 16 0zM9 9l1.5 2M12 8v3M15 9l-1.5 2M4 15h16v1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z" />
  ),
  rice: (
    <path d="M3 12h18a9 7.5 0 0 1-18 0zM6 12a6 4.5 0 0 1 12 0M10 8.5h.01M13 9h.01M11.5 6.5h.01" />
  ),
  curry: (
    <path d="M5 9h14v6a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5zM3 11h2M19 11h2M8 3.5c0 .8.8 1.2.8 2M12 3.5c0 .8.8 1.2.8 2M16 3.5c0 .8.8 1.2.8 2" />
  ),
  soup: (
    <path d="M3 11h18a9 7.5 0 0 1-18 0zM15 11l5-7M8 4c0 1 1 1.5 1 2.5M11.5 4c0 1 1 1.5 1 2.5" />
  ),
  salad: (
    <path d="M5 19C5 10 10 5 20 4c-1 10-6 15-15 15zM5 19l8-8" />
  ),
  starters: (
    <>
      <path d="M3.5 20.5 20.5 3.5" />
      <rect x="6.5" y="13.5" width="4" height="4" rx="1" transform="rotate(45 8.5 15.5)" />
      <rect x="10" y="10" width="4" height="4" rx="1" transform="rotate(45 12 12)" />
      <rect x="13.5" y="6.5" width="4" height="4" rx="1" transform="rotate(45 15.5 8.5)" />
    </>
  ),
  fries: (
    <path d="M6 10h12l-1.5 10.5a1 1 0 0 1-1 .9h-7a1 1 0 0 1-1-.9zM8 10V4.5M10.5 10V3M13 10V4M15.5 10V5" />
  ),
  sizzler: (
    <path d="M12 21c-4 0-6.5-2.6-6.5-6 0-3.5 3-5.5 3.5-9.5 2 1.5 3 3.5 3 5.5 1-1 1.5-2.2 1.6-3.5 2.4 1.8 4.4 4.6 4.4 7.5 0 3.4-2.5 6-6 6z" />
  ),
  chicken: (
    <>
      <path d="M13 15.8c3.6.7 8-1.8 8-6.3A6.5 6.5 0 0 0 14.5 3C10 3 7.5 7.4 8.2 11zM8.2 11l-3.4 3.4M13 15.8l-3.4 3.4" />
      <circle cx="4" cy="16.3" r="1.7" />
      <circle cx="7.7" cy="20" r="1.7" />
    </>
  ),
  fish: (
    <>
      <path d="M3 12c3-4.5 8-6 12-4l5-3v14l-5-3c-4 2-9 .5-12-4z" />
      <circle cx="7.5" cy="11" r=".8" />
    </>
  ),
  cheese: (
    <>
      <path d="M3 15 13 6l8 4M3 15h18v4H3z" />
      <circle cx="9" cy="17" r="1" />
      <circle cx="15.5" cy="17" r="1" />
    </>
  ),
};

export const CATEGORY_ICON_KEYS = Object.keys(DRAWINGS);

/** Human labels for the owner's picker. */
export const CATEGORY_ICON_LABELS = {
  plate: 'Plate', thali: 'Thali / combo', coffee: 'Coffee', tea: 'Tea', juice: 'Juice', shake: 'Shake',
  mocktail: 'Mocktail', cold: 'Cold', icecream: 'Ice cream', cake: 'Cake', pastry: 'Pastry',
  breakfast: 'Breakfast', bread: 'Bread', sandwich: 'Sandwich', burger: 'Burger', pizza: 'Pizza',
  pasta: 'Pasta', noodles: 'Noodles', dumpling: 'Momos', rice: 'Rice', curry: 'Curry', soup: 'Soup',
  salad: 'Salad', starters: 'Starters', fries: 'Fries', sizzler: 'Sizzler', chicken: 'Chicken',
  fish: 'Fish', cheese: 'Cheese',
};

/**
 * Name → icon guess for a category the owner has not picked one for. Order
 * matters: the first rule whose word starts a word of the name wins, so
 * "Cold Coffee" is coffee and "Ice Cream" is ice cream, not cold. Matching on
 * word starts keeps "tea" out of "Steak" and "sub" out of "Subzi" ... mostly;
 * the owner's pick always beats the guess.
 */
const GUESSES = [
  ['icecream', ['ice cream', 'icecream', 'gelato', 'kulfi', 'sundae']],
  ['coffee', ['coffee', 'espresso', 'latte', 'cappuccino', 'cafe']],
  ['tea', ['tea', 'chai']],
  ['shake', ['shake', 'milkshake', 'frappe', 'smoothie', 'thick']],
  ['mocktail', ['mocktail', 'cocktail', 'mojito', 'cooler']],
  ['juice', ['juice', 'lemonade', 'nimbu', 'sharbat', 'drink', 'beverage']],
  ['soup', ['soup', 'shorba']],
  ['cake', ['dessert', 'cake', 'sweet', 'mithai', 'brownie']],
  ['pastry', ['pastr', 'bakery', 'bake', 'muffin', 'cupcake', 'croissant', 'cookie']],
  ['breakfast', ['breakfast', 'brunch', 'egg', 'omelet']],
  ['pizza', ['pizz']],
  ['burger', ['burger']],
  ['pasta', ['pasta', 'spaghetti', 'penne', 'lasagn']],
  ['dumpling', ['momo', 'dumpling', 'dimsum', 'dim sum']],
  ['noodles', ['noodle', 'chinese', 'ramen', 'chowmein', 'hakka', 'asian', 'oriental', 'wok']],
  ['sandwich', ['sandwich', 'sub', 'wrap', 'roll', 'panini', 'burrito', 'frankie']],
  ['bread', ['bread', 'roti', 'naan', 'paratha', 'kulcha', 'toast']],
  ['rice', ['rice', 'biryani', 'pulao', 'khichdi', 'bowl']],
  ['thali', ['combo', 'thali', 'meal', 'platter']],
  ['sizzler', ['sizzl']],
  ['fries', ['fries', 'nachos', 'side', 'loaded']],
  ['cheese', ['cheese', 'fondue']],
  ['fish', ['fish', 'seafood', 'prawn']],
  ['chicken', ['chicken', 'non veg', 'non-veg', 'mutton', 'meat']],
  ['salad', ['salad']],
  ['starters', ['starter', 'appeti', 'tikka', 'kebab', 'tandoor', 'grill', 'bbq', 'snack', 'small plate', 'piccol', 'chaat']],
  ['curry', ['curry', 'main', 'gravy', 'sabzi', 'dal', 'punjabi']],
  ['cold', ['cold', 'iced', 'ice']],
];

export function guessCategoryIcon(name) {
  const n = ` ${String(name || '').toLowerCase().replace(/[^a-z\s-]/g, ' ')}`;
  for (const [icon, words] of GUESSES) {
    if (words.some((w) => n.includes(` ${w}`))) return icon;
  }
  return 'plate';
}

/** The owner's pick when it is a known icon, else the guess from the name. */
export function iconKeyFor(name, chosen) {
  const pick = chosen?.[name];
  return pick && DRAWINGS[pick] ? pick : guessCategoryIcon(name);
}

export function CategoryIcon({ icon, className = 'h-6 w-6' }) {
  const drawing = DRAWINGS[icon] || DRAWINGS.plate;
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      data-icon={DRAWINGS[icon] ? icon : 'plate'}
    >
      {drawing}
    </svg>
  );
}

/** The "All" tile's icon — four squares; not an owner choice. */
export function AllCategoriesIcon({ className = 'h-6 w-6' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="4" y="4" width="7" height="7" rx="1.5" />
      <rect x="13" y="4" width="7" height="7" rx="1.5" />
      <rect x="4" y="13" width="7" height="7" rx="1.5" />
      <rect x="13" y="13" width="7" height="7" rx="1.5" />
    </svg>
  );
}

/** The "For you" tile's icon — a sparkle; not an owner choice. */
export function ForYouIcon({ className = 'h-6 w-6' }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM18.5 16l.7 2 2 .7-2 .7-.7 2-.7-2-2-.7 2-.7z" />
    </svg>
  );
}
