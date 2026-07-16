import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import { getMarketingConfig, recordScan } from '../../marketingApi.js';

/**
 * Glamour QR menu v2 — evening-menu dark theme with the patterns that repeat
 * across Dribbble/Behance/Pinterest digital menus: sticky glass search,
 * category chip rail, chef's-picks carousel, floating CTA.
 */

const SERIF = { fontFamily: "'Playfair Display', Georgia, serif" };

const TILE_TONES = [
  'from-amber-500/35 to-orange-600/20 text-amber-200',
  'from-rose-500/30 to-red-600/15 text-rose-200',
  'from-emerald-500/30 to-teal-600/15 text-emerald-200',
  'from-sky-500/30 to-indigo-600/15 text-sky-200',
  'from-fuchsia-500/30 to-purple-600/15 text-fuchsia-200',
];

function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}
function SparkIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16l.9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9L19 16z" />
    </svg>
  );
}
function SearchIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="11" cy="11" r="7" />
      <path strokeLinecap="round" d="M20 20l-3.5-3.5" />
    </svg>
  );
}
function XIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

function itemPriceLabel(item) {
  if (item.priceVariants?.length) {
    const prices = item.priceVariants.map((v) => Number(v.price)).filter((p) => !Number.isNaN(p));
    if (prices.length) return `₹${Math.min(...prices)}+`;
  }
  return item.price != null ? `₹${item.price}` : '—';
}

function Monogram({ item, index, className, textClass = 'text-2xl' }) {
  const tone = TILE_TONES[index % TILE_TONES.length];
  const initial = (item.name || '?').trim().charAt(0).toUpperCase();
  return item.imageUrl ? (
    <img src={item.imageUrl} alt="" loading="lazy" className={`${className} object-cover ring-1 ring-white/10`} />
  ) : (
    <div className={`${className} flex items-center justify-center bg-gradient-to-br ${tone} ring-1 ring-white/10`}>
      <span className={textClass} style={SERIF}>{initial}</span>
    </div>
  );
}

function FeaturedCard({ item, index }) {
  return (
    <div
      className="menu-row w-40 shrink-0 snap-start overflow-hidden rounded-3xl bg-white/[0.04] ring-1 ring-white/10"
      style={{ animationDelay: `${index * 60}ms` }}
    >
      <Monogram item={item} index={index} className="h-28 w-full rounded-none" textClass="text-4xl" />
      <div className="p-3">
        <p className="line-clamp-1 text-sm font-semibold text-[#F5EFE7]">{item.name}</p>
        <div className="mt-1 flex items-center justify-between">
          <span className="text-sm font-semibold tabular-nums text-amber-300">{itemPriceLabel(item)}</span>
          <span className="flex items-center gap-1 text-[10px] uppercase tracking-wide text-amber-200/70">
            <SparkIcon className="h-3 w-3" /> Pick
          </span>
        </div>
      </div>
    </div>
  );
}

function MenuRow({ item, index }) {
  return (
    <li
      className="menu-row flex items-center gap-4 border-b border-white/5 py-4 last:border-b-0"
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
    >
      <Monogram item={item} index={index} className="h-16 w-16 shrink-0 rounded-2xl" />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold leading-snug text-[#F5EFE7]">{item.name}</p>
        {item.description ? (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[#A89D8D]">{item.description}</p>
        ) : null}
      </div>
      <span className="shrink-0 text-[15px] font-semibold tabular-nums text-amber-300">{itemPriceLabel(item)}</span>
    </li>
  );
}

export default function MarketingMenuPage() {
  const { restaurantId } = useParams();
  const [menu, setMenu] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [activeCat, setActiveCat] = useState('All');
  const searchRef = useRef(null);

  useEffect(() => {
    let alive = true;
    Promise.all([getPublicMenu(restaurantId), getMarketingConfig(restaurantId)])
      .then(([m, c]) => {
        if (!alive) return;
        setMenu(m);
        setConfig(c);
      })
      .catch(() => alive && setError('Could not load the menu. Please try again.'));
    recordScan(restaurantId, { surface: 'menu' }).catch(() => {});
    return () => { alive = false; };
  }, [restaurantId]);

  const allItems = useMemo(
    () => (menu?.items || []).filter((it) => it.isAvailable !== false),
    [menu]
  );
  const categories = useMemo(
    () => ['All', ...new Set(allItems.map((it) => it.category || 'Menu'))],
    [allItems]
  );
  const featured = useMemo(() => {
    const seen = new Set();
    const picks = [];
    for (const it of allItems) {
      const cat = it.category || 'Menu';
      if (!seen.has(cat)) { seen.add(cat); picks.push(it); }
      if (picks.length >= 6) break;
    }
    return picks;
  }, [allItems]);

  const searching = query.trim().length > 0;
  const visible = useMemo(() => {
    let items = allItems;
    if (activeCat !== 'All') items = items.filter((it) => (it.category || 'Menu') === activeCat);
    if (searching) {
      const q = query.trim().toLowerCase();
      items = items.filter(
        (it) =>
          it.name?.toLowerCase().includes(q) ||
          it.description?.toLowerCase().includes(q) ||
          it.category?.toLowerCase().includes(q)
      );
    }
    return items;
  }, [allItems, activeCat, query, searching]);

  const grouped = useMemo(() => {
    const byCat = new Map();
    for (const it of visible) {
      const cat = it.category || 'Menu';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(it);
    }
    return [...byCat.entries()];
  }, [visible]);

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#171310] p-6 text-center text-sm text-[#A89D8D]">
        {error}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#171310] text-[#F5EFE7]">
      <style>{`
        .menu-row { opacity: 0; animation: menuRise 420ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        @keyframes menuRise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) { .menu-row { animation: none; opacity: 1; } }
        .chip-rail::-webkit-scrollbar { display: none; }
      `}</style>

      {/* Hero */}
      <header className="relative overflow-hidden px-6 pb-6 pt-10 text-center">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(120% 90% at 50% -20%, rgba(232,180,76,0.28) 0%, rgba(232,180,76,0.08) 40%, transparent 70%)',
          }}
        />
        <p className="relative mb-2 text-[11px] font-semibold uppercase tracking-[0.35em] text-amber-300/80">Menu</p>
        <h1 className="relative text-4xl leading-tight" style={SERIF}>{config ? config.name : ' '}</h1>
        <div className="relative mx-auto mt-3 flex items-center justify-center gap-3 text-amber-300/60">
          <span className="h-px w-12 bg-gradient-to-r from-transparent to-amber-300/50" />
          <StarIcon className="h-3 w-3" />
          <span className="h-px w-12 bg-gradient-to-l from-transparent to-amber-300/50" />
        </div>
      </header>

      {/* Sticky glass search + category rail */}
      <div className="sticky top-0 z-20 border-b border-white/5 bg-[#171310]/85 px-5 pb-3 pt-3 backdrop-blur-xl">
        <div className="mx-auto max-w-lg">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#A89D8D]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chai, momos, sandwich…"
              inputMode="search"
              className="min-h-[46px] w-full rounded-full border border-white/10 bg-white/[0.06] pl-11 pr-11 text-sm text-[#F5EFE7] placeholder-[#8A7F70] outline-none transition duration-200 focus:border-amber-300/50 focus:bg-white/[0.09]"
            />
            {searching ? (
              <button
                onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full text-[#A89D8D] transition hover:bg-white/10 active:scale-95"
              >
                <XIcon className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          {categories.length > 2 ? (
            <div className="chip-rail -mx-5 mt-3 flex snap-x gap-2 overflow-x-auto px-5" style={{ scrollbarWidth: 'none' }}>
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => setActiveCat(cat)}
                  className={`shrink-0 snap-start rounded-full px-4 py-2 text-xs font-semibold transition duration-200 active:scale-95 ${
                    activeCat === cat
                      ? 'bg-gradient-to-br from-amber-300 to-amber-500 text-[#221B14] shadow-lg shadow-amber-900/30'
                      : 'border border-white/10 bg-white/[0.04] text-[#CDC3B4] hover:bg-white/[0.08]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <main className="mx-auto max-w-lg px-5 pb-32 pt-6">
        {/* Today's special — glowing ticket */}
        {config?.todaySpecial?.text && !searching ? (
          <div
            className="relative mb-7 overflow-hidden rounded-2xl p-[1px]"
            style={{ background: 'linear-gradient(135deg, rgba(232,180,76,0.9), rgba(232,180,76,0.15) 60%, rgba(232,180,76,0.5))' }}
          >
            <div className="relative rounded-2xl bg-[#221B14] px-5 py-4">
              <div
                className="pointer-events-none absolute inset-0 rounded-2xl"
                style={{ background: 'radial-gradient(80% 120% at 10% 0%, rgba(232,180,76,0.15), transparent 60%)' }}
              />
              <div className="relative flex items-start gap-3">
                <span className="mt-0.5 text-amber-300"><SparkIcon className="h-5 w-5" /></span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-amber-300/90">Today's special</p>
                  <p className="mt-1 text-lg leading-snug text-[#F5EFE7]" style={SERIF}>{config.todaySpecial.text}</p>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* Chef's picks carousel */}
        {!searching && activeCat === 'All' && featured.length >= 3 ? (
          <section className="mb-8">
            <div className="mb-3 flex items-baseline gap-3">
              <h2 className="text-xl text-amber-100" style={SERIF}>Chef's picks</h2>
              <span className="h-px flex-1 bg-gradient-to-r from-white/15 to-transparent" />
            </div>
            <div className="chip-rail -mx-5 flex snap-x gap-3 overflow-x-auto px-5 pb-1" style={{ scrollbarWidth: 'none' }}>
              {featured.map((item, i) => (
                <FeaturedCard key={item._id} item={item} index={i} />
              ))}
            </div>
          </section>
        ) : null}

        {!menu || !config ? (
          <div className="space-y-4">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-20 animate-pulse rounded-2xl bg-white/5" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="py-16 text-center">
            <p className="text-lg text-amber-100" style={SERIF}>Nothing matches "{query}"</p>
            <p className="mt-1 text-sm text-[#A89D8D]">Try another dish, or browse the full menu.</p>
            <button
              onClick={() => { setQuery(''); setActiveCat('All'); }}
              className="mt-4 rounded-full border border-white/15 px-5 py-2.5 text-sm font-medium text-[#F5EFE7] transition hover:bg-white/10 active:scale-95"
            >
              Show everything
            </button>
          </div>
        ) : (
          grouped.map(([category, items]) => (
            <section key={category} className="mb-8">
              <div className="mb-2 flex items-baseline gap-3">
                <h2 className="text-xl text-amber-100" style={SERIF}>{category}</h2>
                <span className="h-px flex-1 bg-gradient-to-r from-white/15 to-transparent" />
                <span className="text-[11px] tabular-nums text-[#A89D8D]">{items.length}</span>
              </div>
              <ul>
                {items.map((item, i) => (
                  <MenuRow key={item._id} item={item} index={i} />
                ))}
              </ul>
            </section>
          ))
        )}
      </main>

      {/* Floating rate-us CTA */}
      <div
        className="fixed inset-x-0 bottom-0 z-10 flex justify-center px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-8"
        style={{ background: 'linear-gradient(to top, rgba(23,19,16,0.95) 30%, transparent)' }}
      >
        <Link
          to={`/rev/${restaurantId}`}
          className="flex min-h-[48px] w-full max-w-lg items-center justify-center gap-2 rounded-full px-6 text-[15px] font-semibold text-[#221B14] shadow-lg shadow-amber-900/40 transition duration-150 active:scale-[0.98]"
          style={{ background: 'linear-gradient(135deg, #F2C464, #E8A93C)' }}
        >
          <StarIcon className="h-4 w-4" />
          Loved it? Rate us — takes 30 seconds
        </Link>
      </div>
    </div>
  );
}
