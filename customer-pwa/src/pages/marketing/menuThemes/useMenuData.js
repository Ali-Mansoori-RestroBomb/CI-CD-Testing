import { useEffect, useMemo, useRef, useState } from 'react';
import { getPublicMenu } from '../../../api.js';
import { getMarketingConfig, recordScan } from '../../../marketingApi.js';

/** Shared data + search/filter state for all menu themes. */
export function useMenuData(restaurantId) {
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

  const loading = !menu || !config;

  return {
    menu, config, error, loading,
    query, setQuery, searching, searchRef,
    activeCat, setActiveCat, categories,
    featured, visible, grouped,
  };
}

export function itemPriceLabel(item) {
  if (item.priceVariants?.length) {
    const prices = item.priceVariants.map((v) => Number(v.price)).filter((p) => !Number.isNaN(p));
    if (prices.length) return `₹${Math.min(...prices)}+`;
  }
  return item.price != null ? `₹${item.price}` : '—';
}
