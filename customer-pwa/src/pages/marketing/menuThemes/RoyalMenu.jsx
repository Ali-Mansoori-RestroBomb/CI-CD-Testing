import { Link } from 'react-router-dom';
import { itemPriceLabel } from './useMenuData.js';

/**
 * Royal menu theme v2 — art-deco gold-foil drama: near-black canvas, ornate
 * double-rule frames with corner accents, shimmering gold-gradient title,
 * photo cards in gilt frames, diamond dividers, shine-sweep CTA.
 */

const SERIF = { fontFamily: "'Playfair Display', Georgia, serif" };
const GOLD_TEXT = {
  ...SERIF,
  background: 'linear-gradient(100deg, #B98A2F 15%, #F6E27A 38%, #FFF3B0 50%, #F6E27A 62%, #B98A2F 85%)',
  backgroundSize: '200% 100%',
  WebkitBackgroundClip: 'text',
  backgroundClip: 'text',
  color: 'transparent',
};

function StarIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.5l2.9 6.2 6.6.8-4.9 4.6 1.3 6.5-5.9-3.3-5.9 3.3 1.3-6.5L2.5 9.5l6.6-.8L12 2.5z" />
    </svg>
  );
}
function DiamondIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 3l7 9-7 9-7-9 7-9z" />
    </svg>
  );
}
function CrownIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 18h16M4 18l-1.5-9L8 12l4-7 4 7 5.5-3L20 18" />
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

/** Ornate frame corners. */
function Corners() {
  const base = 'pointer-events-none absolute h-5 w-5 border-[#C9A24B]/70';
  return (
    <>
      <span className={`${base} left-2 top-2 border-l border-t`} />
      <span className={`${base} right-2 top-2 border-r border-t`} />
      <span className={`${base} bottom-2 left-2 border-b border-l`} />
      <span className={`${base} bottom-2 right-2 border-b border-r`} />
    </>
  );
}

function Divider() {
  return (
    <div className="my-1 flex items-center justify-center gap-2 text-[#C9A24B]/60" aria-hidden>
      <span className="h-px w-16 bg-gradient-to-r from-transparent to-[#C9A24B]/50" />
      <DiamondIcon className="h-2 w-2" />
      <span className="h-px w-16 bg-gradient-to-l from-transparent to-[#C9A24B]/50" />
    </div>
  );
}

function Monogram({ item, className, textClass = 'text-2xl' }) {
  const initial = (item.name || '?').trim().charAt(0).toUpperCase();
  return item.imageUrl ? (
    <img src={item.imageUrl} alt="" loading="lazy" className={`${className} object-cover`} />
  ) : (
    <div className={`${className} flex items-center justify-center bg-gradient-to-br from-[#2E2415] to-[#1A140C] text-[#E8CE7F]`}>
      <span className={textClass} style={SERIF}>{initial}</span>
    </div>
  );
}

function FeaturedCard({ item, index }) {
  return (
    <div
      className="royal-rise w-44 shrink-0 snap-start overflow-hidden rounded-xl border border-[#C9A24B]/50 bg-[#191510] p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)]"
      style={{ animationDelay: `${index * 70}ms` }}
    >
      <div className="overflow-hidden rounded-lg">
        <Monogram item={item} className="h-32 w-full" textClass="text-5xl" />
      </div>
      <div className="px-2 pb-2 pt-2.5 text-center">
        <p className="line-clamp-1 text-sm text-[#F1E8D8]" style={SERIF}>{item.name}</p>
        <p className="mt-0.5 text-sm font-semibold tabular-nums text-[#E8CE7F]">{itemPriceLabel(item)}</p>
      </div>
    </div>
  );
}

function MenuRow({ item, index }) {
  return (
    <li className="royal-rise flex items-center gap-4 py-4" style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}>
      <div className="relative shrink-0 rounded-lg border border-[#C9A24B]/40 p-1">
        <Monogram item={item} className="h-16 w-16 rounded-md" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[16px] leading-snug text-[#F1E8D8]" style={SERIF}>{item.name}</p>
        {item.description ? (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[#8F8574]">{item.description}</p>
        ) : null}
      </div>
      <span className="shrink-0 text-[16px] font-semibold tabular-nums" style={GOLD_TEXT}>
        {itemPriceLabel(item)}
      </span>
    </li>
  );
}

export default function RoyalMenu({ restaurantId, data }) {
  const {
    config, error, loading,
    query, setQuery, searching, searchRef,
    activeCat, setActiveCat, categories,
    featured, grouped, visible,
  } = data;

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-[#12100D] p-6 text-center text-sm text-[#8F8574]">
        {error}
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-[#12100D] text-[#F1E8D8]">
      <style>{`
        .royal-rise { opacity: 0; animation: royalRise 480ms cubic-bezier(0.22, 1, 0.36, 1) forwards; }
        @keyframes royalRise { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: none; } }
        .foil { animation: foilSweep 5s ease-in-out infinite; }
        @keyframes foilSweep { 0%,100% { background-position: 0% 50%; } 50% { background-position: 100% 50%; } }
        .shine { position: relative; overflow: hidden; }
        .shine::after { content: ''; position: absolute; inset: 0; transform: translateX(-120%) skewX(-20deg);
          background: linear-gradient(90deg, transparent, rgba(255,255,255,0.35), transparent); width: 60%;
          animation: shineSweep 3.2s ease-in-out infinite; }
        @keyframes shineSweep { 0%, 60% { transform: translateX(-120%) skewX(-20deg); } 90%, 100% { transform: translateX(320%) skewX(-20deg); } }
        .chip-rail::-webkit-scrollbar { display: none; }
        @media (prefers-reduced-motion: reduce) {
          .royal-rise { animation: none; opacity: 1; }
          .foil { animation: none; }
          .shine::after { animation: none; display: none; }
        }
      `}</style>

      {/* Hero — gilt frame */}
      <header className="px-5 pb-5 pt-8">
        <div
          className="relative mx-auto max-w-lg rounded-xl border border-[#C9A24B]/50 px-6 pb-7 pt-8 text-center"
          style={{ background: 'radial-gradient(120% 100% at 50% 0%, rgba(201,162,75,0.14), transparent 65%)' }}
        >
          <span className="pointer-events-none absolute inset-[6px] rounded-lg border border-[#C9A24B]/25" />
          <Corners />
          <div className="mx-auto mb-2 w-fit text-[#C9A24B]"><CrownIcon className="h-6 w-6" /></div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.45em] text-[#C9A24B]">Fine Menu</p>
          <h1 className="foil text-4xl leading-tight" style={GOLD_TEXT}>
            {config ? config.name : ' '}
          </h1>
          <div className="mt-3"><Divider /></div>
        </div>
      </header>

      {/* Sticky search + chips */}
      <div className="sticky top-0 z-20 border-b border-[#C9A24B]/15 bg-[#12100D]/90 px-5 pb-3 pt-3 backdrop-blur-xl">
        <div className="mx-auto max-w-lg">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8F8574]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the menu…"
              inputMode="search"
              className="min-h-[46px] w-full rounded-full border border-[#C9A24B]/35 bg-[#1B1610] pl-11 pr-11 text-sm text-[#F1E8D8] placeholder-[#6E6555] outline-none transition duration-200 focus:border-[#E8CE7F]/70 focus:bg-[#211B13]"
              style={SERIF}
            />
            {searching ? (
              <button
                onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-[#8F8574] transition hover:bg-white/5 active:scale-90"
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
                    className={`shrink-0 snap-start rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-wider transition duration-200 active:scale-95 ${
                      on
                        ? 'border-transparent bg-gradient-to-br from-[#F6E27A] to-[#C9A24B] text-[#241C0F] shadow-[0_4px_16px_rgba(201,162,75,0.35)]'
                        : 'border-[#C9A24B]/35 bg-transparent text-[#CBB78C] hover:bg-[#C9A24B]/10'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      <main className="mx-auto max-w-lg px-5 pb-32 pt-6">
        {/* Today's special — gilt plaque */}
        {config?.todaySpecial?.text && !searching ? (
          <div className="royal-rise relative mb-8 rounded-xl border border-[#C9A24B]/60 bg-[#1B1610] px-6 py-5 text-center shadow-[0_12px_40px_rgba(0,0,0,0.45)]">
            <span className="pointer-events-none absolute inset-[5px] rounded-lg border border-[#C9A24B]/25" />
            <Corners />
            <p className="text-[10px] font-bold uppercase tracking-[0.4em] text-[#C9A24B]">Today's Special</p>
            <p className="mt-2 text-xl italic leading-snug text-[#F1E8D8]" style={SERIF}>
              {config.todaySpecial.text}
            </p>
          </div>
        ) : null}

        {/* Signature dishes */}
        {!searching && activeCat === 'All' && featured.length >= 3 ? (
          <section className="mb-9">
            <div className="mb-1 text-center">
              <h2 className="text-[13px] font-semibold uppercase tracking-[0.4em] text-[#C9A24B]">Signature</h2>
            </div>
            <Divider />
            <div className="chip-rail -mx-5 mt-3 flex snap-x gap-4 overflow-x-auto px-5 pb-2" style={{ scrollbarWidth: 'none' }}>
              {featured.map((item, i) => (
                <FeaturedCard key={item._id} item={item} index={i} />
              ))}
            </div>
          </section>
        ) : null}

        {loading ? (
          <div className="space-y-4">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-20 animate-pulse rounded-xl bg-[#C9A24B]/10" />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="royal-rise py-16 text-center">
            <p className="text-xl italic" style={{ ...SERIF, color: '#F1E8D8' }}>Nothing named "{query}" tonight</p>
            <p className="mt-1 text-sm text-[#8F8574]">The rest of the menu awaits.</p>
            <button
              onClick={() => { setQuery(''); setActiveCat('All'); }}
              className="mt-5 rounded-full border border-[#C9A24B]/50 px-6 py-2.5 text-xs font-semibold uppercase tracking-widest text-[#E8CE7F] transition hover:bg-[#C9A24B]/10 active:scale-95"
            >
              View full menu
            </button>
          </div>
        ) : (
          grouped.map(([category, items]) => (
            <section key={category} className="mb-9">
              <div className="mb-1 text-center">
                <h2 className="text-[13px] font-semibold uppercase tracking-[0.4em] text-[#C9A24B]">{category}</h2>
              </div>
              <Divider />
              <ul className="mt-2 divide-y divide-[#C9A24B]/10">
                {items.map((item, i) => (
                  <MenuRow key={item._id} item={item} index={i} />
                ))}
              </ul>
            </section>
          ))
        )}
      </main>

      {/* Floating rate-us CTA — gold with shine sweep */}
      <div
        className="fixed inset-x-0 bottom-0 z-10 flex justify-center px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10"
        style={{ background: 'linear-gradient(to top, rgba(18,16,13,0.96) 35%, transparent)' }}
      >
        <Link
          to={`/rev/${restaurantId}`}
          className="shine flex min-h-[50px] w-full max-w-lg items-center justify-center gap-2 rounded-full text-[14px] font-bold uppercase tracking-wider text-[#241C0F] shadow-[0_10px_30px_rgba(201,162,75,0.35)] transition duration-150 active:scale-[0.98]"
          style={{ background: 'linear-gradient(135deg, #F6E27A, #C9A24B)' }}
        >
          <StarIcon className="h-4 w-4" />
          Loved it? Rate us
        </Link>
      </div>
    </div>
  );
}
