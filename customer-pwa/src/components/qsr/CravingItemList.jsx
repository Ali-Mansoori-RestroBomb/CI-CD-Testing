import { useMemo } from 'react';
import QsrItemCard from './QsrItemCard.jsx';

export default function CravingItemList({
  craving,
  menuItems = [],
  cart = [],
  bestsellers = [],
  onAddToCart,
  onViewDetail,
  getEffectivePrice,
}) {
  const bestsellerMap = useMemo(() => {
    const m = new Map();
    (bestsellers || []).forEach((b) => {
      const id = (b.menuItemId ?? b._id)?.toString?.();
      if (id) m.set(id, b);
    });
    return m;
  }, [bestsellers]);

  const filteredItems = useMemo(() => {
    let items;
    if (craving?.courseOrders) {
      items = menuItems.filter((i) => craving.courseOrders.includes(i.courseOrder));
    } else if (craving?.treeItemIds?.length) {
      const idSet = new Set(craving.treeItemIds.map(String));
      items = menuItems.filter((i) => idSet.has(String(i._id)));
    } else {
      items = menuItems;
    }

    return [...items].sort((a, b) => {
      const aUnavail = a.isAvailable === false ? 1 : 0;
      const bUnavail = b.isAvailable === false ? 1 : 0;
      if (aUnavail !== bUnavail) return aUnavail - bUnavail;
      const aBest = bestsellerMap.has(String(a._id)) ? 1 : 0;
      const bBest = bestsellerMap.has(String(b._id)) ? 1 : 0;
      if (bBest !== aBest) return bBest - aBest;
      return (getEffectivePrice(b) ?? 0) - (getEffectivePrice(a) ?? 0);
    });
  }, [craving, menuItems, bestsellerMap, getEffectivePrice]);

  return (
    <div className="animate-crossfade-in space-y-3 px-4 py-3">
      {filteredItems.length === 0 ? (
        <p className="py-12 text-center text-sm text-gray-400">No items found</p>
      ) : (
        filteredItems.map((item) => {
          const itemId = item._id?.toString?.() ?? item._id;
          const cartEntry = cart.find(
            (c) => (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId
          );
          const b = bestsellerMap.get(itemId);
          return (
            <QsrItemCard
              key={itemId}
              item={item}
              effectivePrice={getEffectivePrice(item)}
              cartQty={cartEntry?.quantity || 0}
              isBestseller={!!b}
              avgRating={item.avgRating ?? b?.avgRating}
              onAddToCart={onAddToCart}
              onViewDetail={onViewDetail}
            />
          );
        })
      )}
    </div>
  );
}
