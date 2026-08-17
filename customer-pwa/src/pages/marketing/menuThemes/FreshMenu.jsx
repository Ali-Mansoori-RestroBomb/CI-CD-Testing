import { Link } from 'react-router-dom';
import { itemPriceLabel } from './useMenuData.js';
import { buildAccent } from './accent.js';

/**
 * Fresh menu theme — botanical editorial: airy tinted canvas, deep ink,
 * Playfair italic accents, classic dotted price leaders, leaf flourishes.
 * The owner's brand accent recolors the whole garden (default: sage green).
 */

const SERIF = { fontFamily: "'Playfair Display', Georgia, serif" };

const DEFAULTS = {
  ink: '#1E3A2F',
  sage: '#5A7A62',
  faint: '#93A897',
  bg: '#F6FAF4',
  wash: '#E9F1EA',
  line: '#C3D2C5',
  ring: '#DCE7DD',
  divider: '#EAF2EB',
};

function colorsFor(accentHex) {
  const A = buildAccent(accentHex);
  if (!A) return DEFAULTS;
  return {
    ink: A.deeper,
    sage: A.deep,
    faint: A.muted,
    bg: A.softer,
    wash: A.soft,
    line: A.alpha(0.35),
    ring: A.alpha(0.25),
    divider: A.alpha(0.15),
  };
}

function LeafIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path strokeLinecap="round" strokeLinejoin="round" d="M5 19C5 9 11 4 20 4c0 9-5 15-15 15zM5 19c3-5 7-9 11-11" />
    </svg>
  );
}
function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}
function SearchIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <circle cx="11" cy="11" r="7" />
      <path strokeLinecap="round" d="M20 20l-3.5-3.5" />
    </svg>
  );
}
function XIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function MenuRow({ item, index, C }) {
  return (
    <li className="fresh-rise flex items-center gap-4 py-4" style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}>
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt=""
          loading="lazy"
          className="h-[76px] w-[76px] shrink-0 rounded-2xl object-cover shadow-sm ring-1"
          style={{ '--tw-ring-color': C.ring }}
        />
      ) : (
        <div className="flex h-[76px] w-[76px] shrink-0 items-center justify-center rounded-2xl ring-1" style={{ background: C.wash, '--tw-ring-color': C.ring }}>
          <span className="text-2xl italic" style={{ ...SERIF, color: C.sage }}>
            {(item.name || '?').trim().charAt(0).toUpperCase()}
          </span>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <p className="text-[16px] font-semibold" style={{ ...SERIF, color: C.ink }}>{item.name}</p>
          <span
            className="mx-1 flex-1 border-b border-dotted"
            style={{ borderColor: C.line, transform: 'translateY(-3px)' }}
          />
          <span className="shrink-0 text-[15px] font-semibold tabular-nums" style={{ color: C.ink }}>
            {itemPriceLabel(item)}
          </span>
        </div>
        {item.description ? (
          <p className="mt-1 text-[13px] italic leading-relaxed" style={{ ...SERIF, color: C.sage }}>
            {item.description}
          </p>
        ) : null}
      </div>
    </li>
  );
}

export default function FreshMenu({ restaurantId, data }) {
  const {
    config, error, loading,
    query, setQuery, searching, searchRef,
    activeCat, setActiveCat, categories,
    grouped, visible,
  } = data;

  const C = colorsFor(config?.menuAccent);

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6 text-center text-sm" style={{ background: C.bg, color: C.sage }}>
        {error}
      </div>
    );
  }

  return (
    <div className="min-h-dvh" style={{ background: C.bg, color: C.ink }}>
      <style>{`
        .fresh-rise { opacity: 0; animation: freshRise 480ms ease-out forwards; }
        @keyframes freshRise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }
        .leaf-sway { transform-origin: bottom center; animation: sway 5s ease-in-out infinite alternate; }
        @keyframes sway { from { transform: rotate(-6deg); } to { transform: rotate(6deg); } }
        .chip-rail::-webkit-scrollbar { display: none; }
        @media (prefers-reduced-motion: reduce) { .fresh-rise { animation: none; opacity: 1; } .leaf-sway { animation: none; } }
      `}</style>

      {/* Hero */}
      <header className="relative px-6 pb-5 pt-12 text-center">
        <div className="mx-auto mb-3 w-fit leaf-sway" style={{ color: C.sage }}>
          <LeafIcon className="h-7 w-7" />
        </div>
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.4em]" style={{ color: C.sage }}>
          Seasonal · Fresh · Daily
        </p>
        <h1 className="text-4xl italic leading-tight" style={{ ...SERIF, color: C.ink }}>
          {config ? config.name : ' '}
        </h1>
        <div className="mx-auto mt-4 flex items-center justify-center gap-3" style={{ color: C.faint }}>
          <span className="h-px w-14" style={{ background: `linear-gradient(to right, transparent, ${C.line})` }} />
          <LeafIcon className="h-3.5 w-3.5" />
          <span className="h-px w-14" style={{ background: `linear-gradient(to left, transparent, ${C.line})` }} />
        </div>
      </header>

      {/* Sticky search + chips */}
      <div className="sticky top-0 z-20 border-b px-5 pb-3 pt-3 backdrop-blur-lg" style={{ borderColor: C.divider, background: `color-mix(in srgb, ${C.bg} 88%, transparent)` }}>
        <div className="mx-auto max-w-lg">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-1 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: C.faint }} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the menu…"
              inputMode="search"
              className="min-h-[44px] w-full border-b-2 bg-transparent pl-8 pr-10 text-[15px] italic outline-none transition-colors duration-200"
              style={{ ...SERIF, borderColor: query ? C.sage : C.line, color: C.ink }}
            />
            {searching ? (
              <button
                onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                aria-label="Clear search"
                className="absolute right-0 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full transition active:scale-90"
                style={{ color: C.sage }}
              >
                <XIcon className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          {categories.length > 2 ? (
            <div className="chip-rail -mx-5 mt-3 flex snap-x gap-2 overflow-x-auto px-5" style={{ scrollbarWidth: 'none' }}>
              {categories.map((cat) => {
                const on = activeCat === cat;
                return (
                  <button
                    key={cat}
                    onClick={() => setActiveCat(cat)}
                    className="shrink-0 snap-start rounded-full px-4 py-2 text-xs font-semibold uppercase tracking-wider transition duration-200 active:scale-95"
                    style={on
                      ? { background: C.ink, color: C.bg }
                      : { border: `1px solid ${C.line}`, color: C.sage, background: 'white' }}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      <main className="mx-auto max-w-lg px-6 pb-32 pt-6">
        {/* Today's special — pressed-flower note */}
        {config?.todaySpecial?.text && !searching ? (
          <div className="fresh-rise mb-8 rounded-lg border bg-white p-5 text-center shadow-sm" style={{ borderColor: C.ring }}>
            <p className="text-[10px] font-semibold uppercase tracking-[0.35em]" style={{ color: C.sage }}>
              Today's special
            </p>
            <p className="mt-2 text-xl italic leading-snug" style={{ ...SERIF, color: C.ink }}>
              "{config.todaySpecial.text}"
            </p>
            <div className="mx-auto mt-3 w-fit" style={{ color: C.faint }}>
              <LeafIcon className="h-4 w-4" />
            </div>
          </div>
        ) : null}

        {loading ? (
          <div className="space-y-5">
            {[...Array(6)].map((_, i) => (
              <div key={i} className="h-10 animate-pulse rounded" style={{ background: C.wash }} />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="fresh-rise py-16 text-center">
            <p className="text-xl italic" style={{ ...SERIF, color: C.ink }}>Nothing called "{query}" today</p>
            <p className="mt-1 text-sm" style={{ color: C.sage }}>The garden has plenty else.</p>
            <button
              onClick={() => { setQuery(''); setActiveCat('All'); }}
              className="mt-5 rounded-full px-6 py-2.5 text-xs font-semibold uppercase tracking-wider transition active:scale-95"
              style={{ background: C.ink, color: C.bg }}
            >
              See the full menu
            </button>
          </div>
        ) : (
          grouped.map(([category, items]) => (
            <section key={category} className="mb-9">
              <div className="mb-1 text-center">
                <h2 className="text-[13px] font-semibold uppercase tracking-[0.35em]" style={{ color: C.sage }}>
                  {category}
                </h2>
                <div className="mx-auto mt-2 h-px w-10" style={{ background: C.line }} />
              </div>
              <ul className="divide-y" style={{ '--tw-divide-opacity': 1, borderColor: C.divider }}>
                {items.map((item, i) => (
                  <MenuRow key={item._id} item={item} index={i} C={C} />
                ))}
              </ul>
            </section>
          ))
        )}
      </main>

      {/* Floating rate-us CTA */}
      <div
        className="fixed inset-x-0 bottom-0 z-10 flex justify-center px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10"
        style={{ background: `linear-gradient(to top, color-mix(in srgb, ${C.bg} 96%, transparent) 35%, transparent)` }}
      >
        <Link
          to={`/rev/${restaurantId}`}
          className="flex min-h-[50px] w-full max-w-lg items-center justify-center gap-2 rounded-full text-[14px] font-semibold uppercase tracking-wider shadow-lg transition duration-150 active:scale-[0.98]"
          style={{ background: C.ink, color: C.bg, boxShadow: `0 10px 25px color-mix(in srgb, ${C.ink} 35%, transparent)` }}
        >
          <StarIcon className="h-4 w-4" />
          Loved it? Rate us
        </Link>
      </div>
    </div>
  );
}
