import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getPublicMenu } from '../../api.js';
import { getMarketingConfig, recordScan } from '../../marketingApi.js';

function ForkKnifeIcon({ className }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
      <path d="M7 3v7a2 2 0 0 0 2 2v9M7 3v4M11 3v4M16 3c-1.5 0-2.5 2-2.5 5s1 4 2.5 4v9" strokeLinecap="round" />
    </svg>
  );
}

function itemPriceLabel(item) {
  if (item.priceVariants?.length) {
    const prices = item.priceVariants.map((v) => Number(v.price)).filter((p) => !Number.isNaN(p));
    if (prices.length) return `₹${Math.min(...prices)} onwards`;
  }
  return item.price != null ? `₹${item.price}` : '—';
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

  if (error) return <div className="p-6 text-center text-sm text-gray-500">{error}</div>;
  if (!menu || !config) return <div className="p-6 text-center text-sm text-gray-400">Loading menu…</div>;

  return (
    <div className="mx-auto max-w-lg pb-16">
      <header className="px-4 pt-6 pb-2">
        <h1 className="text-xl font-bold text-gray-900">{config.name}</h1>
        <p className="text-xs text-gray-500">Menu</p>
      </header>

      {config.todaySpecial?.text ? (
        <div className="mx-4 mb-3 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-amber-700">Today's special</p>
          <p className="text-sm text-amber-900">{config.todaySpecial.text}</p>
        </div>
      ) : null}

      {grouped.map(([category, items]) => (
        <section key={category} className="px-4 py-2">
          <h2 className="text-sm font-semibold text-gray-700 mb-2">{category}</h2>
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item._id} className="flex items-center gap-3 rounded-xl border border-gray-100 bg-white p-2 shadow-sm">
                <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-gray-100 flex items-center justify-center text-gray-300">
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <ForkKnifeIcon className="h-6 w-6" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-gray-900">{item.name}</p>
                  {item.description ? <p className="truncate text-xs text-gray-500">{item.description}</p> : null}
                </div>
                <span className="shrink-0 text-sm font-semibold text-gray-800">{itemPriceLabel(item)}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}

      <footer className="mt-6 px-4 text-center">
        <Link to={`/rev/${restaurantId}`} className="text-sm font-medium text-primary-600 underline">
          Loved it? Rate us
        </Link>
      </footer>
    </div>
  );
}
