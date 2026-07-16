import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import { getMarketingConfig, recordScan } from '../../marketingApi.js';

/**
 * Glamour QR menu — "evening menu" treatment: deep espresso backdrop, warm gold,
 * Playfair Display for the culinary voice. Photos when available; warm monogram
 * tiles when not, so a photo-less menu still looks intentional.
 */

const SERIF = { fontFamily: "'Playfair Display', Georgia, serif" };

/** Warm hue rotation for monogram tiles — keyed by item index so it's stable. */
const TILE_TONES = [
  'from-amber-500/30 to-orange-600/20 text-amber-200',
  'from-rose-500/25 to-red-600/15 text-rose-200',
  'from-emerald-500/25 to-teal-600/15 text-emerald-200',
  'from-sky-500/25 to-indigo-600/15 text-sky-200',
  'from-fuchsia-500/25 to-purple-600/15 text-fuchsia-200',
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

function itemPriceLabel(item) {
  if (item.priceVariants?.length) {
    const prices = item.priceVariants.map((v) => Number(v.price)).filter((p) => !Number.isNaN(p));
    if (prices.length) return `₹${Math.min(...prices)}+`;
  }
  return item.price != null ? `₹${item.price}` : '—';
}

function MenuRow({ item, index }) {
  const tone = TILE_TONES[index % TILE_TONES.length];
  const initial = (item.name || '?').trim().charAt(0).toUpperCase();
  return (
    <li
      className="menu-row flex items-center gap-4 border-b border-white/5 py-4 last:border-b-0"
      style={{ animationDelay: `${Math.min(index, 12) * 45}ms` }}
    >
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt=""
          width="64"
          height="64"
          loading="lazy"
          className="h-16 w-16 shrink-0 rounded-2xl object-cover ring-1 ring-white/10"
        />
      ) : (
        <div
          className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br ${tone} ring-1 ring-white/10`}
        >
          <span className="text-2xl" style={SERIF}>{initial}</span>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold leading-snug text-[#F5EFE7]">{item.name}</p>
        {item.description ? (
          <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-[#A89D8D]">{item.description}</p>
        ) : null}
      </div>
      <span className="shrink-0 text-[15px] font-semibold tabular-nums text-amber-300">
        {itemPriceLabel(item)}
      </span>
    </li>
  );
}

export default function MarketingMenuPage() {
  const { restaurantId } = useParams();
  const [menu, setMenu] = useState(null);
  const [config, setConfig] = useState(null);
  const [error, setError] = useState('');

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

  const grouped = useMemo(() => {
    const items = (menu?.items || []).filter((it) => it.isAvailable !== false);
    const byCat = new Map();
    for (const it of items) {
      const cat = it.category || 'Menu';
      if (!byCat.has(cat)) byCat.set(cat, []);
      byCat.get(cat).push(it);
    }
    return [...byCat.entries()];
  }, [menu]);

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
      `}</style>

      {/* Hero */}
      <header className="relative overflow-hidden px-6 pb-8 pt-12 text-center">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(120% 90% at 50% -20%, rgba(232,180,76,0.28) 0%, rgba(232,180,76,0.08) 40%, transparent 70%)',
          }}
        />
        <p className="relative mb-3 text-[11px] font-semibold uppercase tracking-[0.35em] text-amber-300/80">
          Menu
        </p>
        <h1 className="relative text-4xl leading-tight" style={SERIF}>
          {config ? config.name : ' '}
        </h1>
        <div className="relative mx-auto mt-4 flex items-center justify-center gap-3 text-amber-300/60">
          <span className="h-px w-12 bg-gradient-to-r from-transparent to-amber-300/50" />
          <StarIcon className="h-3 w-3" />
          <span className="h-px w-12 bg-gradient-to-l from-transparent to-amber-300/50" />
        </div>
      </header>

      <main className="mx-auto max-w-lg px-5 pb-32">
        {/* Today's special — glowing ticket */}
        {config?.todaySpecial?.text ? (
          <div className="relative mb-8 overflow-hidden rounded-2xl p-[1px]" style={{ background: 'linear-gradient(135deg, rgba(232,180,76,0.9), rgba(232,180,76,0.15) 60%, rgba(232,180,76,0.5))' }}>
            <div className="relative rounded-2xl bg-[#221B14] px-5 py-4">
              <div
                className="pointer-events-none absolute inset-0 rounded-2xl"
                style={{ background: 'radial-gradient(80% 120% at 10% 0%, rgba(232,180,76,0.15), transparent 60%)' }}
              />
              <div className="relative flex items-start gap-3">
                <span className="mt-0.5 text-amber-300"><SparkIcon className="h-5 w-5" /></span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-amber-300/90">Today's special</p>
                  <p className="mt-1 text-lg leading-snug text-[#F5EFE7]" style={SERIF}>
                    {config.todaySpecial.text}
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {!menu || !config ? (
          <div className="space-y-4">
            {[...Array(5)].map((_, i) => (
              <div key={i} className="h-20 animate-pulse rounded-2xl bg-white/5" />
            ))}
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
      <div className="fixed inset-x-0 bottom-0 z-10 flex justify-center px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-8" style={{ background: 'linear-gradient(to top, rgba(23,19,16,0.95) 30%, transparent)' }}>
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
