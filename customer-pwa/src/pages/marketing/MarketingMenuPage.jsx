import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import { getMarketingConfig, recordScan } from '../../marketingApi.js';

/**
 * Lively QR menu v3 — the appetizing-playful school (Zomato/Foodpanda/Tubik
 * case studies): warm cream base, floating gradient blobs, marquee ribbon,
 * tilted sticker tiles, steam over the title, bouncy motion. All motion
 * respects prefers-reduced-motion.
 */

const DISPLAY = { fontFamily: "'Bricolage Grotesque', 'Inter', system-ui, sans-serif" };

/** Sticker palette — rotates per item. bg / text / soft shadow. */
const STICKERS = [
  { bg: 'bg-orange-100', text: 'text-orange-600', shadow: 'shadow-orange-200' },
  { bg: 'bg-pink-100', text: 'text-pink-600', shadow: 'shadow-pink-200' },
  { bg: 'bg-teal-100', text: 'text-teal-600', shadow: 'shadow-teal-200' },
  { bg: 'bg-violet-100', text: 'text-violet-600', shadow: 'shadow-violet-200' },
  { bg: 'bg-amber-100', text: 'text-amber-600', shadow: 'shadow-amber-200' },
  { bg: 'bg-sky-100', text: 'text-sky-600', shadow: 'shadow-sky-200' },
];

const CHIP_COLORS = [
  'data-[on=true]:bg-orange-500',
  'data-[on=true]:bg-pink-500',
  'data-[on=true]:bg-teal-500',
  'data-[on=true]:bg-violet-500',
  'data-[on=true]:bg-amber-500',
  'data-[on=true]:bg-sky-500',
];

function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}
function SearchIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
      <circle cx="11" cy="11" r="7" />
      <path strokeLinecap="round" d="M20 20l-3.5-3.5" />
    </svg>
  );
}
function XIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4">
      <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}
function FlameIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 22c-4.4 0-7.5-3-7.5-7.2 0-3.1 2-5.6 3.6-7.6.5-.6 1.4-.3 1.5.5.1 1 .5 2 1.2 2.6.2-2.4 1.2-5.6 3.7-7.9.6-.5 1.5 0 1.4.8-.2 1.7.2 3.4 1.4 4.9 1.3 1.7 2.2 3.9 2.2 6.7 0 4.2-3.1 7.2-7.5 7.2z" />
    </svg>
  );
}
function Squiggle({ className }) {
  return (
    <svg className={className} viewBox="0 0 80 12" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
      <path d="M2 8c6-8 10 8 16 0s10 8 16 0 10 8 16 0 10 8 16 0" />
    </svg>
  );
}
/** Rising steam lines for the hero. */
function Steam({ className }) {
  return (
    <svg className={className} viewBox="0 0 60 40" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
      <path className="steam steam-1" d="M15 36c-4-6 4-10 0-16s4-10 0-16" />
      <path className="steam steam-2" d="M30 36c-4-6 4-10 0-16s4-10 0-16" />
      <path className="steam steam-3" d="M45 36c-4-6 4-10 0-16s4-10 0-16" />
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

function StickerTile({ item, index, size = 'h-16 w-16', textSize = 'text-2xl', tilt = true }) {
  const s = STICKERS[index % STICKERS.length];
  const rotation = tilt ? (index % 2 === 0 ? '-rotate-3' : 'rotate-3') : '';
  const initial = (item.name || '?').trim().charAt(0).toUpperCase();
  return item.imageUrl ? (
    <img
      src={item.imageUrl}
      alt=""
      loading="lazy"
      className={`${size} shrink-0 ${rotation} rounded-2xl object-cover shadow-lg ${s.shadow}`}
    />
  ) : (
    <div className={`${size} shrink-0 ${rotation} flex items-center justify-center rounded-2xl ${s.bg} ${s.text} shadow-lg ${s.shadow}`}>
      <span className={`${textSize} font-extrabold`} style={DISPLAY}>{initial}</span>
    </div>
  );
}

function FeaturedCard({ item, index }) {
  return (
    <div
      className="menu-pop bob w-40 shrink-0 snap-start rounded-3xl border-2 border-stone-900/90 bg-white p-3 shadow-[4px_4px_0_rgba(28,25,23,0.9)]"
      style={{ animationDelay: `${index * 70}ms`, '--bob-delay': `${index * 0.35}s` }}
    >
      <StickerTile item={item} index={index} size="h-24 w-full" textSize="text-5xl" tilt={false} />
      <p className="mt-2 line-clamp-1 text-sm font-bold text-stone-900" style={DISPLAY}>{item.name}</p>
      <div className="mt-1 flex items-center justify-between">
        <span className="text-sm font-extrabold tabular-nums text-orange-600">{itemPriceLabel(item)}</span>
        <span className="flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-[10px] font-bold uppercase text-orange-600">
          <FlameIcon className="h-3 w-3" /> Hot
        </span>
      </div>
    </div>
  );
}

function MenuRow({ item, index }) {
  return (
    <li
      className="menu-pop mb-3 flex items-center gap-4 rounded-3xl border-2 border-stone-900/10 bg-white p-3 shadow-sm transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:scale-[0.99]"
      style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}
    >
      <StickerTile item={item} index={index} />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-bold leading-snug text-stone-900" style={DISPLAY}>{item.name}</p>
        {item.description ? (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-stone-500">{item.description}</p>
        ) : null}
      </div>
      <span className="shrink-0 rounded-xl bg-stone-900 px-2.5 py-1.5 text-sm font-extrabold tabular-nums text-amber-300">
        {itemPriceLabel(item)}
      </span>
    </li>
  );
}

const MARQUEE_WORDS = ['Fresh', 'Garma garam', 'Made with love', 'Full taste', 'Ekdum mast'];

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

  const allItems = useMemo(() => (menu?.items || []).filter((it) => it.isAvailable !== false), [menu]);
  const categories = useMemo(() => ['All', ...new Set(allItems.map((it) => it.category || 'Menu'))], [allItems]);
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
      <div className="flex min-h-dvh items-center justify-center bg-[#FFF7EC] p-6 text-center text-sm text-stone-500">
        {error}
      </div>
    );
  }

  return (
    <div className="relative min-h-dvh overflow-x-hidden bg-[#FFF7EC] text-stone-900">
      <style>{`
        .menu-pop { opacity: 0; animation: popRise 460ms cubic-bezier(0.34, 1.4, 0.64, 1) forwards; }
        @keyframes popRise { from { opacity: 0; transform: translateY(14px) scale(0.97); } to { opacity: 1; transform: none; } }
        .blob { position: absolute; border-radius: 9999px; filter: blur(60px); opacity: 0.55; animation: drift 14s ease-in-out infinite alternate; }
        @keyframes drift { from { transform: translate(0,0) scale(1); } to { transform: translate(30px,-24px) scale(1.15); } }
        .steam path { stroke-dasharray: 60; animation: steamUp 2.6s ease-in-out infinite; opacity: 0; }
        .steam-2 { animation-delay: .5s !important; } .steam-3 { animation-delay: 1s !important; }
        @keyframes steamUp { 0% { stroke-dashoffset: 60; opacity: 0; transform: translateY(4px);} 35% {opacity:.8;} 100% { stroke-dashoffset: 0; opacity: 0; transform: translateY(-4px);} }
        .marquee-track { display: flex; gap: 2.5rem; width: max-content; animation: marquee 18s linear infinite; }
        @keyframes marquee { to { transform: translateX(-50%); } }
        .bob { animation-name: popRise, bobble; animation-duration: 460ms, 3.4s; animation-timing-function: cubic-bezier(0.34,1.4,0.64,1), ease-in-out; animation-iteration-count: 1, infinite; animation-fill-mode: forwards, none; animation-delay: var(--bob-delay, 0s); }
        @keyframes bobble { 0%,100% { transform: translateY(0); } 50% { transform: translateY(-4px); } }
        .chip-rail::-webkit-scrollbar { display: none; }
        @media (prefers-reduced-motion: reduce) {
          .menu-pop, .bob { animation: none; opacity: 1; }
          .blob, .steam path, .marquee-track { animation: none; }
          .steam path { opacity: .5; }
        }
      `}</style>

      {/* Floating color blobs */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        <div className="blob left-[-60px] top-[-40px] h-56 w-56 bg-orange-300" />
        <div className="blob right-[-70px] top-24 h-64 w-64 bg-pink-300" style={{ animationDelay: '2s' }} />
        <div className="blob left-1/3 top-[420px] h-52 w-52 bg-teal-200" style={{ animationDelay: '4s' }} />
      </div>

      {/* Hero */}
      <header className="relative px-6 pb-4 pt-10 text-center">
        <div className="mx-auto mb-1 w-fit text-orange-400">
          <Steam className="steam h-9 w-14" />
        </div>
        <h1 className="text-[2.6rem] font-extrabold leading-[1.05] tracking-tight" style={DISPLAY}>
          {config ? config.name : ' '}
        </h1>
        <div className="mx-auto mt-2 w-fit -rotate-1 rounded-full bg-stone-900 px-4 py-1.5 text-[11px] font-bold uppercase tracking-[0.25em] text-amber-300">
          The Menu
        </div>
        <Squiggle className="mx-auto mt-3 h-3 w-24 text-orange-400" />
      </header>

      {/* Marquee ribbon */}
      <div className="relative mb-4 -rotate-1 overflow-hidden border-y-2 border-stone-900 bg-amber-300 py-2" aria-hidden>
        <div className="marquee-track">
          {[...MARQUEE_WORDS, ...MARQUEE_WORDS, ...MARQUEE_WORDS, ...MARQUEE_WORDS].map((w, i) => (
            <span key={i} className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-stone-900" style={DISPLAY}>
              <StarIcon className="h-3 w-3" /> {w}
            </span>
          ))}
        </div>
      </div>

      {/* Sticky search + chips */}
      <div className="sticky top-0 z-20 bg-[#FFF7EC]/85 px-5 pb-3 pt-3 backdrop-blur-xl">
        <div className="mx-auto max-w-lg">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Craving something? Search…"
              inputMode="search"
              className="min-h-[48px] w-full rounded-full border-2 border-stone-900 bg-white pl-11 pr-11 text-sm font-medium text-stone-900 placeholder-stone-400 shadow-[3px_3px_0_rgba(28,25,23,0.9)] outline-none transition duration-200 focus:shadow-[1px_1px_0_rgba(28,25,23,0.9)] focus:translate-x-[2px] focus:translate-y-[2px]"
            />
            {searching ? (
              <button
                onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-stone-100 text-stone-500 transition hover:bg-stone-200 active:scale-90"
              >
                <XIcon className="h-4 w-4" />
              </button>
            ) : null}
          </div>

          {categories.length > 2 ? (
            <div className="chip-rail -mx-5 mt-3 flex snap-x gap-2 overflow-x-auto px-5" style={{ scrollbarWidth: 'none' }}>
              {categories.map((cat, i) => (
                <button
                  key={cat}
                  data-on={activeCat === cat}
                  onClick={() => setActiveCat(cat)}
                  className={`shrink-0 snap-start rounded-full border-2 border-stone-900 px-4 py-2 text-xs font-extrabold transition duration-150 active:scale-90 ${CHIP_COLORS[i % CHIP_COLORS.length]} data-[on=true]:text-white data-[on=true]:shadow-[2px_2px_0_rgba(28,25,23,0.9)] data-[on=false]:bg-white data-[on=false]:text-stone-700`}
                  style={DISPLAY}
                >
                  {cat}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <main className="relative mx-auto max-w-lg px-5 pb-32 pt-5">
        {/* Today's special — tilted coupon */}
        {config?.todaySpecial?.text && !searching ? (
          <div className="menu-pop mb-7 -rotate-1 rounded-3xl border-2 border-dashed border-stone-900 bg-gradient-to-br from-amber-200 via-orange-200 to-pink-200 p-5 shadow-[5px_5px_0_rgba(28,25,23,0.9)]">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 rotate-6 rounded-xl bg-stone-900 p-2 text-amber-300"><FlameIcon className="h-5 w-5" /></span>
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-[0.3em] text-stone-700">Today's special</p>
                <p className="mt-1 text-xl font-extrabold leading-snug text-stone-900" style={DISPLAY}>
                  {config.todaySpecial.text}
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {/* Chef's picks */}
        {!searching && activeCat === 'All' && featured.length >= 3 ? (
          <section className="mb-8">
            <div className="mb-3 flex items-center gap-2">
              <h2 className="text-2xl font-extrabold" style={DISPLAY}>Chef's picks</h2>
              <FlameIcon className="h-5 w-5 text-orange-500" />
            </div>
            <div className="chip-rail -mx-5 flex snap-x gap-4 overflow-x-auto px-5 pb-2" style={{ scrollbarWidth: 'none' }}>
              {featured.map((item, i) => (
                <FeaturedCard key={item._id} item={item} index={i} />
              ))}
            </div>
          </section>
        ) : null}

        {!menu || !config ? (
          <div className="space-y-3">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-[88px] animate-pulse rounded-3xl bg-orange-100/70" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="menu-pop py-14 text-center">
            <p className="text-2xl font-extrabold" style={DISPLAY}>No "{query}" here…</p>
            <p className="mt-1 text-sm text-stone-500">But there's plenty more that's tasty.</p>
            <button
              onClick={() => { setQuery(''); setActiveCat('All'); }}
              className="mt-4 rounded-full border-2 border-stone-900 bg-white px-6 py-2.5 text-sm font-extrabold shadow-[3px_3px_0_rgba(28,25,23,0.9)] transition active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_rgba(28,25,23,0.9)]"
              style={DISPLAY}
            >
              Show everything
            </button>
          </div>
        ) : (
          grouped.map(([category, items]) => (
            <section key={category} className="mb-7">
              <div className="mb-3 flex items-center gap-3">
                <h2 className="text-2xl font-extrabold" style={DISPLAY}>{category}</h2>
                <span className="rounded-full bg-stone-900 px-2 py-0.5 text-[11px] font-bold tabular-nums text-amber-300">
                  {items.length}
                </span>
                <Squiggle className="h-2.5 w-16 text-orange-300" />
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
        className="fixed inset-x-0 bottom-0 z-10 flex justify-center px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10"
        style={{ background: 'linear-gradient(to top, rgba(255,247,236,0.96) 35%, transparent)' }}
      >
        <Link
          to={`/rev/${restaurantId}`}
          className="flex min-h-[52px] w-full max-w-lg items-center justify-center gap-2 rounded-full border-2 border-stone-900 bg-gradient-to-r from-orange-500 to-pink-500 px-6 text-[15px] font-extrabold text-white shadow-[4px_4px_0_rgba(28,25,23,0.9)] transition duration-150 active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_rgba(28,25,23,0.9)]"
          style={DISPLAY}
        >
          <StarIcon className="h-4 w-4" />
          Loved it? Rate us — 30 seconds
        </Link>
      </div>
    </div>
  );
}
