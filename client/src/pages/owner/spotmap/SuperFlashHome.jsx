// client/src/pages/owner/spotmap/SuperFlashHome.jsx
//
// Super Flash POS's item-picking grid: the whole menu on one scroll (sticky
// per-category headers, no tab-switching), reusing OrderScreen's exact
// tap-routing decision (needsPicker/hasOptions, menuItemPicker.js) and the
// real ItemPickerSheet for anything that needs a choice. Cart state lives in
// the parent (SuperFlashScreen, Task 4) so it can also feed SettleSheet.
import { useMemo, useState } from 'react';
import ItemPickerSheet from './ItemPickerSheet.jsx';
import { needsPicker as needsPickerBase, hasOptions as hasOptionsBase } from '../../../utils/menuItemPicker.js';
import { channelPrice, isChannelItem } from '../../../utils/channelPrice.js';
import { orderCategories } from '../../../utils/categoryOrder.js';

const rupee = (n) => `₹${Number(n || 0)}`;

export default function SuperFlashHome({ restaurantId, restaurant, menu, categoryColors, cart, onCartChange }) {
  const [query, setQuery] = useState('');
  const [pickerItem, setPickerItem] = useState(null);

  const needsPicker = (item) => needsPickerBase(item, isChannelItem);
  const hasOptions = (item) => hasOptionsBase(item);

  // price-override offers (type: 'price_override') are baked into item.offerPrice
  // SERVER-SIDE (menu.controller.js#listItems -> getActivePriceOverrides), the same
  // way OrderScreen.jsx's effectivePrice()/baseDisplayPrice() (OrderScreen.jsx:426-436)
  // read it — no client-side offer evaluation needed here.
  // No zone (AC/non-AC) resolution here — a counter target always has a null
  // zone (mirrors OrderScreen's own effectivePrice()), so reading the item's
  // plain price/channelPrice is currently always correct for Super Flash POS.
  // Stays safe only because this screen has no dine-in zone concept; a
  // new-model item defined with exactly ONE size variant (no explicit AC/
  // non-AC pair) could theoretically diverge if that assumption ever changes.
  const baseDisplayPrice = (item) => channelPrice(item, 'takeaway') ?? item.price;
  const effectivePrice = (item) => {
    const base = baseDisplayPrice(item);
    const op = item?.offerPrice != null ? Number(item.offerPrice) : null;
    if (op != null && op < base) return op;
    return base;
  };

  const qtyFor = (menuItemId) =>
    (cart || []).filter((c) => String(c.menuItemId) === String(menuItemId))
      .reduce((s, c) => s + c.quantity, 0);

  // Owner-arranged first, then alphabetical — same as OrderScreen's left rail
  // (OrderScreen.jsx:482-486, orderCategories from categoryOrder.js). On a
  // single continuous scroll, category order IS the navigation model, so
  // ignoring settings.categoryOrder here would silently discard the owner's
  // arrangement on exactly the screen built for finding things fast.
  const savedOrder = restaurant?.settings?.categoryOrder;
  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = (menu || []).filter((m) =>
      m.isAvailable !== false && (!q || m.name.toLowerCase().includes(q)));
    const byCategory = new Map();
    for (const m of visible) {
      const cat = m.category || 'Other';
      if (!byCategory.has(cat)) byCategory.set(cat, []);
      byCategory.get(cat).push(m);
    }
    const ordered = orderCategories([...byCategory.keys()], savedOrder);
    return ordered.map((cat) => [cat, byCategory.get(cat)]);
  }, [menu, query, savedOrder]);

  const addDirect = (item) => {
    const price = effectivePrice(item);
    const next = [...(cart || [])];
    const i = next.findIndex((c) => String(c.menuItemId) === String(item._id) && !c.selectedModifiers?.length);
    if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity + 1 };
    else next.push({
      menuItemId: item._id, name: item.name, price, quantity: 1,
      // Mineral water and any other MenuItem.taxExempt dish — same flag
      // OrderScreen's add() stamps (OrderScreen.jsx:692), read by
      // SuperFlashScreen's exemptItemsTotal to keep GST off an exempt line.
      ...(item.taxExempt ? { taxExempt: true } : {}),
    });
    onCartChange(next);
  };

  const decDirect = (menuItemId) => {
    const next = (cart || [])
      .map((c) => (String(c.menuItemId) === String(menuItemId) ? { ...c, quantity: c.quantity - 1 } : c))
      .filter((c) => c.quantity > 0);
    onCartChange(next);
  };

  const handleTap = (item) => {
    if (item.isAvailable === false) return;
    if (needsPicker(item)) setPickerItem(item);
    else addDirect(item);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="shrink-0 border-b bg-white px-4 py-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search menu items…"
          className="w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 px-3 text-sm focus:border-primary-400 focus:bg-white focus:outline-none"
        />
      </div>

      {/* pb-24 on mobile compensates for SuperFlashScreen's `fixed bottom-0` bar
          (md:hidden) sitting over the last row of cards — same convention
          QsrPosPage uses for its own fixed bottom bar (QsrPosPage.jsx:1019). */}
      <div className="flex-1 overflow-y-auto p-4 pb-24 md:pb-4 space-y-6">
        {grouped.map(([category, items]) => (
          <div key={category}>
            <h3 className="sticky top-0 z-10 -mx-4 mb-2 bg-white/95 backdrop-blur px-4 py-1.5 text-xs font-bold uppercase tracking-wide text-gray-400">
              {category}
            </h3>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {items.map((m) => {
                const qty = qtyFor(m._id);
                const optioned = hasOptions(m);
                const base = baseDisplayPrice(m);
                const effective = effectivePrice(m);
                const hasOffer = effective < base;
                return (
                  <button
                    key={m._id}
                    onClick={() => handleTap(m)}
                    aria-label={`${m.name} — ${rupee(effective)}`}
                    className="relative flex flex-col items-center justify-center rounded-2xl border border-gray-200 bg-white p-4 text-center shadow-sm transition hover:shadow-md active:scale-[0.96] min-h-[104px]"
                    style={{ borderTopColor: categoryColors?.[category] || '#e5e7eb', borderTopWidth: 4 }}
                  >
                    {m.isVeg && qty === 0 && (
                      <span className="absolute left-3 top-3 h-2.5 w-2.5 rounded-full bg-green-500" />
                    )}
                    {qty > 0 && optioned && (
                      <span className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full bg-primary-600 text-sm font-extrabold text-white shadow">
                        {qty}
                      </span>
                    )}
                    <span className="text-sm font-semibold text-gray-800 leading-tight">{m.name}</span>
                    {/* Price-override offers (item.offerPrice, baked in server-side) drop the
                        price automatically — same markup as OrderScreen.jsx's hasOffer display
                        (struck-through base + effective price + "offer" tag). Silent/automatic:
                        no offers-rail or badge is added to this grid beyond this per-item price. */}
                    <span className="mt-1.5 flex items-center justify-center gap-1 flex-wrap">
                      {hasOffer ? (
                        <>
                          <span className="line-through tabular-nums text-sm text-gray-400 font-medium">{rupee(base)}</span>
                          <span className="text-lg font-extrabold tabular-nums text-orange-600">{rupee(effective)}</span>
                          <span className="inline-flex items-center gap-0.5 bg-orange-100 text-orange-700 rounded px-1 py-0.5 text-[10px] font-black leading-none">
                            <svg className="w-2.5 h-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                              <path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
                              <circle cx="7" cy="7" r="1.5" />
                            </svg>
                            offer
                          </span>
                        </>
                      ) : (
                        <span className="text-lg font-extrabold tabular-nums text-gray-900">{rupee(base)}</span>
                      )}
                    </span>
                    {qty > 0 && !optioned && (
                      <span
                        className="mt-1.5 inline-flex items-center overflow-hidden rounded-lg border-2 border-primary-600"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label="Decrease quantity"
                          onClick={(e) => { e.stopPropagation(); decDirect(m._id); }}
                          className="flex h-8 w-8 select-none items-center justify-center text-lg font-black text-primary-600"
                        >
                          −
                        </span>
                        <span className="w-6 select-none text-center text-sm font-black">{qty}</span>
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label="Increase quantity"
                          onClick={(e) => { e.stopPropagation(); addDirect(m); }}
                          className="flex h-8 w-8 select-none items-center justify-center text-lg font-black text-primary-600"
                        >
                          +
                        </span>
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {pickerItem && (
        <ItemPickerSheet
          item={pickerItem}
          effectivePrice={effectivePrice(pickerItem)}
          zoneVariant={null}
          channel="takeaway"
          spotZone={null}
          globalZoneCfg={null}
          upsellItems={(pickerItem.upsellItemIds || [])
            .map((id) => (menu || []).find((m) => String(m._id) === String(id)))
            .filter((u) => u && u.isAvailable !== false)
            .map((u) => ({ _id: u._id, name: u.name, price: effectivePrice(u) }))}
          onAdd={(line, upsellPicks) => {
            const next = [...(cart || []), line];
            for (const u of upsellPicks || []) {
              const i = next.findIndex((l) => String(l.menuItemId) === String(u._id) && l.source === 'upsell');
              if (i >= 0) next[i] = { ...next[i], quantity: next[i].quantity + 1 };
              else next.push({ lineId: `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`, menuItemId: u._id, name: u.name, price: u.price, quantity: 1, source: 'upsell' });
            }
            onCartChange(next);
            setPickerItem(null);
          }}
          onClose={() => setPickerItem(null)}
        />
      )}
    </div>
  );
}
