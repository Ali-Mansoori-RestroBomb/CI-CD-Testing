import { Link } from 'react-router-dom';
import { itemPriceLabel } from './useMenuData.js';
import { buildAccent } from './accent.js';

/**
 * Royal menu theme — art-deco foil drama: near-black canvas, ornate frames
 * with corner accents, shimmering metallic-gradient title, photo cards in
 * gilt frames, diamond dividers, shine-sweep CTA. The owner's brand accent
 * replaces the metal (default: gold).
 */

const SERIF = { fontFamily: "'Playfair Display', Georgia, serif" };

const GOLD = {
  metal: '#C9A24B',
  bright: '#F6E27A',
  brightest: '#FFF3B0',
  deep: '#B98A2F',
  text: '#F1E8D8',
  mutedText: '#8F8574',
  chipText: '#CBB78C',
  onMetal: '#241C0F',
  bg: '#12100D',
  card: '#1B1610',
  cardAlt: '#191510',
  input: '#1B1610',
  alpha: (a) => `rgba(201, 162, 75, ${a})`,
};

function metalFor(accentHex) {
  const A = buildAccent(accentHex);
  if (!A) return GOLD;
  return {
    metal: A.accent,
    bright: A.bright,
    brightest: A.bright,
    deep: A.deep,
    text: '#F1EDE8',
    mutedText: '#8F8A84',
    chipText: A.bright,
    onMetal: A.onAccent,
    bg: '#100F0E',
    card: '#1A1816',
    cardAlt: '#181614',
    input: '#1A1816',
    alpha: A.alpha,
  };
}

function foilText(G) {
  return {
    ...SERIF,
    // backgroundImage LONGHAND — the `background` shorthand resets background-clip.
    backgroundImage: `linear-gradient(100deg, ${G.deep} 15%, ${G.bright} 38%, ${G.brightest} 50%, ${G.bright} 62%, ${G.deep} 85%)`,
    backgroundSize: '200% 100%',
    WebkitBackgroundClip: 'text',
    backgroundClip: 'text',
    WebkitTextFillColor: 'transparent',
    color: 'transparent',
  };
}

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
function Corners({ G }) {
  const base = 'pointer-events-none absolute h-5 w-5';
  const c = { borderColor: G.alpha(0.7) };
  return (
    <>
      <span className={`${base} left-2 top-2 border-l border-t`} style={c} />
      <span className={`${base} right-2 top-2 border-r border-t`} style={c} />
      <span className={`${base} bottom-2 left-2 border-b border-l`} style={c} />
      <span className={`${base} bottom-2 right-2 border-b border-r`} style={c} />
    </>
  );
}

function Divider({ G }) {
  return (
    <div className="my-1 flex items-center justify-center gap-2" style={{ color: G.alpha(0.6) }} aria-hidden>
      <span className="h-px w-16" style={{ background: `linear-gradient(to right, transparent, ${G.alpha(0.5)})` }} />
      <DiamondIcon className="h-2 w-2" />
      <span className="h-px w-16" style={{ background: `linear-gradient(to left, transparent, ${G.alpha(0.5)})` }} />
    </div>
  );
}

function Monogram({ item, G, className, textClass = 'text-2xl' }) {
  const initial = (item.name || '?').trim().charAt(0).toUpperCase();
  return item.imageUrl ? (
    <img src={item.imageUrl} alt="" loading="lazy" className={`${className} object-cover`} />
  ) : (
    <div className={`${className} flex items-center justify-center`} style={{ background: `linear-gradient(135deg, ${G.alpha(0.25)}, ${G.alpha(0.08)})`, color: G.bright }}>
      <span className={textClass} style={SERIF}>{initial}</span>
    </div>
  );
}

function FeaturedCard({ item, index, G }) {
  return (
    <div
      className="royal-rise w-44 shrink-0 snap-start overflow-hidden rounded-xl border p-1.5 shadow-[0_10px_30px_rgba(0,0,0,0.5)]"
      style={{ animationDelay: `${index * 70}ms`, borderColor: G.alpha(0.5), background: G.cardAlt }}
    >
      <div className="overflow-hidden rounded-lg">
        <Monogram item={item} G={G} className="h-32 w-full" textClass="text-5xl" />
      </div>
      <div className="px-2 pb-2 pt-2.5 text-center">
        <p className="line-clamp-1 text-sm" style={{ ...SERIF, color: G.text }}>{item.name}</p>
        <p className="mt-0.5 text-sm font-semibold tabular-nums" style={{ color: G.bright }}>{itemPriceLabel(item)}</p>
      </div>
    </div>
  );
}

function MenuRow({ item, index, G }) {
  return (
    <li className="royal-rise flex items-center gap-4 py-4" style={{ animationDelay: `${Math.min(index, 12) * 40}ms` }}>
      <div className="relative shrink-0 rounded-lg border p-1" style={{ borderColor: G.alpha(0.4) }}>
        <Monogram item={item} G={G} className="h-16 w-16 rounded-md" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[16px] leading-snug" style={{ ...SERIF, color: G.text }}>{item.name}</p>
        {item.description ? (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed" style={{ color: G.mutedText }}>{item.description}</p>
        ) : null}
      </div>
      <span className="shrink-0 text-[16px] font-semibold tabular-nums" style={foilText(G)}>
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

  const G = metalFor(config?.menuAccent);

  if (error) {
    return (
      <div className="flex min-h-dvh items-center justify-center p-6 text-center text-sm" style={{ background: G.bg, color: G.mutedText }}>
        {error}
      </div>
    );
  }

  return (
    <div className="min-h-dvh" style={{ background: G.bg, color: G.text }}>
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
          className="relative mx-auto max-w-lg rounded-xl border px-6 pb-7 pt-8 text-center"
          style={{
            borderColor: G.alpha(0.5),
            background: `radial-gradient(120% 100% at 50% 0%, ${G.alpha(0.14)}, transparent 65%)`,
          }}
        >
          <span className="pointer-events-none absolute inset-[6px] rounded-lg border" style={{ borderColor: G.alpha(0.25) }} />
          <Corners G={G} />
          <div className="mx-auto mb-2 w-fit" style={{ color: G.metal }}><CrownIcon className="h-6 w-6" /></div>
          <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.45em]" style={{ color: G.metal }}>Fine Menu</p>
          <h1 className="foil text-4xl leading-tight" style={foilText(G)}>
            {config ? config.name : ' '}
          </h1>
          <div className="mt-3"><Divider G={G} /></div>
        </div>
      </header>

      {/* Sticky search + chips */}
      <div className="sticky top-0 z-20 border-b px-5 pb-3 pt-3 backdrop-blur-xl" style={{ borderColor: G.alpha(0.15), background: `color-mix(in srgb, ${G.bg} 90%, transparent)` }}>
        <div className="mx-auto max-w-lg">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2" style={{ color: G.mutedText }} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search the menu…"
              inputMode="search"
              className="min-h-[46px] w-full rounded-full border pl-11 pr-11 text-sm outline-none transition duration-200"
              style={{ ...SERIF, borderColor: G.alpha(query ? 0.7 : 0.35), background: G.input, color: G.text }}
            />
            {searching ? (
              <button
                onClick={() => { setQuery(''); searchRef.current?.focus(); }}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full transition hover:bg-white/5 active:scale-90"
                style={{ color: G.mutedText }}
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
                    className="shrink-0 snap-start rounded-full border px-4 py-2 text-xs font-semibold uppercase tracking-wider transition duration-200 active:scale-95"
                    style={on
                      ? { borderColor: 'transparent', background: `linear-gradient(135deg, ${G.bright}, ${G.metal})`, color: G.onMetal, boxShadow: `0 4px 16px ${G.alpha(0.35)}` }
                      : { borderColor: G.alpha(0.35), background: 'transparent', color: G.chipText }}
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
          <div className="royal-rise relative mb-8 rounded-xl border px-6 py-5 text-center shadow-[0_12px_40px_rgba(0,0,0,0.45)]" style={{ borderColor: G.alpha(0.6), background: G.card }}>
            <span className="pointer-events-none absolute inset-[5px] rounded-lg border" style={{ borderColor: G.alpha(0.25) }} />
            <Corners G={G} />
            <p className="text-[10px] font-bold uppercase tracking-[0.4em]" style={{ color: G.metal }}>Today's Special</p>
            <p className="mt-2 text-xl italic leading-snug" style={{ ...SERIF, color: G.text }}>
              {config.todaySpecial.text}
            </p>
          </div>
        ) : null}

        {/* Signature dishes */}
        {!searching && activeCat === 'All' && featured.length >= 3 ? (
          <section className="mb-9">
            <div className="mb-1 text-center">
              <h2 className="text-[13px] font-semibold uppercase tracking-[0.4em]" style={{ color: G.metal }}>Signature</h2>
            </div>
            <Divider G={G} />
            <div className="chip-rail -mx-5 mt-3 flex snap-x gap-4 overflow-x-auto px-5 pb-2" style={{ scrollbarWidth: 'none' }}>
              {featured.map((item, i) => (
                <FeaturedCard key={item._id} item={item} index={i} G={G} />
              ))}
            </div>
          </section>
        ) : null}

        {loading ? (
          <div className="space-y-4">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-20 animate-pulse rounded-xl" style={{ background: G.alpha(0.1) }} />
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="royal-rise py-16 text-center">
            <p className="text-xl italic" style={{ ...SERIF, color: G.text }}>Nothing named "{query}" tonight</p>
            <p className="mt-1 text-sm" style={{ color: G.mutedText }}>The rest of the menu awaits.</p>
            <button
              onClick={() => { setQuery(''); setActiveCat('All'); }}
              className="mt-5 rounded-full border px-6 py-2.5 text-xs font-semibold uppercase tracking-widest transition active:scale-95"
              style={{ borderColor: G.alpha(0.5), color: G.bright }}
            >
              View full menu
            </button>
          </div>
        ) : (
          grouped.map(([category, items]) => (
            <section key={category} className="mb-9">
              <div className="mb-1 text-center">
                <h2 className="text-[13px] font-semibold uppercase tracking-[0.4em]" style={{ color: G.metal }}>{category}</h2>
              </div>
              <Divider G={G} />
              <ul className="mt-2 divide-y" style={{ borderColor: G.alpha(0.1) }}>
                {items.map((item, i) => (
                  <MenuRow key={item._id} item={item} index={i} G={G} />
                ))}
              </ul>
            </section>
          ))
        )}
      </main>

      {/* Floating rate-us CTA — foil with shine sweep */}
      <div
        className="fixed inset-x-0 bottom-0 z-10 flex justify-center px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-10"
        style={{ background: `linear-gradient(to top, color-mix(in srgb, ${G.bg} 96%, transparent) 35%, transparent)` }}
      >
        <Link
          to={`/rev/${restaurantId}`}
          className="shine flex min-h-[50px] w-full max-w-lg items-center justify-center gap-2 rounded-full text-[14px] font-bold uppercase tracking-wider transition duration-150 active:scale-[0.98]"
          style={{ background: `linear-gradient(135deg, ${G.bright}, ${G.metal})`, color: G.onMetal, boxShadow: `0 10px 30px ${G.alpha(0.35)}` }}
        >
          <StarIcon className="h-4 w-4" />
          Loved it? Rate us
        </Link>
      </div>
    </div>
  );
}
