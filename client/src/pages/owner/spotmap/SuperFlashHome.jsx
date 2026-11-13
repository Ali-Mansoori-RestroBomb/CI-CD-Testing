// client/src/pages/owner/spotmap/SuperFlashHome.jsx
//
// Super Flash POS's item-picking grid: the whole menu on one scroll (sticky
// per-category headers, no tab-switching), reusing OrderScreen's exact
// tap-routing decision (needsPicker/hasOptions, menuItemPicker.js) and the
// real ItemPickerSheet for anything that needs a choice. Cart state lives in
// the parent (SuperFlashScreen, Task 4) so it can also feed SettleSheet.
//
// Visual language copied from FlashHome (FlashHome.jsx:9-12) rather than
// invented fresh: warm canvas (#f6f6f4), white cards with the same layered
// soft shadow, tabular-nums numerals, blue as the one accent colour, calm
// press motion. The two screens are the same product family and looked like
// two different apps before this pass — Fast POS used `primary` (an ORANGE,
// tailwind.config.js:37-46) with flat 1px-bordered cards on a plain white
// canvas; nothing here shares a token with FlashHome on purpose anymore.
import { useMemo, useState } from 'react';
import ItemPickerSheet from './ItemPickerSheet.jsx';
import { needsPicker as needsPickerBase, hasOptions as hasOptionsBase } from '../../../utils/menuItemPicker.js';
import { channelPrice, isChannelItem } from '../../../utils/channelPrice.js';
import { orderCategories } from '../../../utils/categoryOrder.js';
import { upsellOn } from '../../../utils/upsellSurface.js';
import { pinnedBestsellers } from './pinnedBestsellers.js';
import { punchAckOn } from './punchAck.jsx';

/** Heading of the pinned block. A real category of the same name wins — see
 *  the clash guard in `grouped` — because the owner's own section must not be
 *  shadowed by ours, and the two would collide on React's key either way. */
const PINNED_LABEL = 'Best sellers';

const rupee = (n) => `₹${Number(n || 0)}`;

// Row card, not a tall tile: a small thumbnail beside the name/price rather
// than a bled-full-width photo. A rush-line screen's whole point is "more of
// the menu visible at once" — a photo occupying 2/3 of a card's height only
// wastes vertical space this screen is supposed to be saving. Shadow/radius/
// press-motion tokens still match FlashHome's card family.
const ITEM_CARD =
  'relative flex items-center gap-2 overflow-hidden rounded-xl bg-white px-2 py-2 text-left ' +
  'shadow-[0_1px_2px_rgba(12,10,9,0.05),0_10px_22px_-16px_rgba(12,10,9,0.35)] ' +
  'transition active:scale-[0.98] motion-reduce:transition-none motion-reduce:active:scale-100 ' +
  'min-h-[60px] cursor-pointer';

// Photo tile (flags.flashTilesPunchAck) — the same tile Flash POS's OrderScreen
// uses: photo on top at 4:3, name and price beneath, ~170px square on a phone.
// A row is a thin target to hit in a rush; a tile is three times the area.
const ITEM_TILE =
  'relative flex flex-col overflow-hidden rounded-2xl bg-white text-left ' +
  'shadow-[0_1px_2px_rgba(12,10,9,0.05),0_10px_22px_-16px_rgba(12,10,9,0.35)] ' +
  'transition active:scale-[0.97] motion-reduce:transition-none motion-reduce:active:scale-100 cursor-pointer';
const TILE_GRID = 'grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-3 items-start';

// Fully opaque, not translucent — a semi-transparent + blurred sticky header
// let the row it was docking over show through underneath it, reading as a
// visual glitch ("clashing") rather than a clean sticky bar once rows got
// this short and many categories can be in view/mid-scroll at once.
const CATEGORY_HEADER =
  'sticky top-0 z-20 -mx-4 mb-1.5 bg-[#f6f6f4] px-4 py-1 text-xs font-bold uppercase ' +
  'tracking-wide text-slate-500 border-b border-slate-200/60';

export default function SuperFlashHome({ restaurantId, restaurant, menu, categoryColors, cart, onCartChange }) {
  const [query, setQuery] = useState('');
  const [pickerItem, setPickerItem] = useState(null);

  // Same gate + fallback OrderScreen.jsx:291,1915-1946 uses: photos are opt-in
  // (denser text-only grid otherwise), and a missing image falls back to a
  // colour tile + first-letter mark rather than blank white.
  const showImages = restaurant?.settings?.fastPos?.showImages === true;
  const pinnedOn = restaurant?.flags?.pinnedBestsellers === true;
  // Tiles are the photo view, so they show photos whatever showImages says.
  const tiles = punchAckOn(restaurant);
  const withMedia = tiles || showImages;

  // Super Flash is a Flash POS screen — it follows Settings → Upsell → Flash POS.
  const upsellEnabled = upsellOn(restaurant, 'flashPos');
  const needsPicker = (item) => needsPickerBase(item, isChannelItem, { upsell: upsellEnabled });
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
    const sections = ordered.map((cat) => [cat, byCategory.get(cat)]);

    // "Best sellers" above the first category — the one block a new cashier can
    // work from without knowing the menu. Suppressed while searching, where the
    // query IS the navigation and a pinned block would just repeat matches.
    //
    // Read from settings.frequentItemIds, NOT from the `favorites` array:
    // useSpotMapData replaces an empty favourites list with the whole menu
    // (useSpotMapData.js:253), and $in does not preserve order, so the ids are
    // the only source that carries both "is there a list at all" and the cron's
    // most-sold-first ordering.
    if (!q && pinnedOn) {
      const pinned = pinnedBestsellers(visible, restaurant?.settings?.frequentItemIds);
      const clashes = ordered.some((c) => c.toLowerCase() === PINNED_LABEL.toLowerCase());
      if (pinned.length && !clashes) sections.unshift([PINNED_LABEL, pinned]);
    }
    return sections;
  }, [menu, query, savedOrder, pinnedOn, restaurant?.settings?.frequentItemIds]);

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
      <div className="shrink-0 border-b border-slate-100 bg-white px-4 py-2">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search menu items…"
          className="w-full rounded-lg border border-slate-200 bg-[#f6f6f4] py-1.5 px-3 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
        />
      </div>

      {/* Bottom padding on mobile compensates for SuperFlashScreen's `fixed
          bottom-0` bar (md:hidden) sitting over the last row of cards — same
          convention QsrPosPage uses for its own fixed bottom bar
          (QsrPosPage.jsx:1019). Uses env(safe-area-inset-bottom) too, same as
          the bar itself, so the reserved space always matches the bar's real
          height on a notched phone rather than a fixed guess that falls short. */}
      <div className="flex-1 overflow-y-auto bg-[#f6f6f4] p-3 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-3 space-y-3">
        {grouped.map(([category, items]) => (
          <div key={category}>
            <h3 className={CATEGORY_HEADER}>
              {category}
            </h3>
            {/* Wide, short row cards (not tall square tiles) pack far more of the
                menu into one screen — a 3-4 column grid of ~60px rows shows
                20-30+ items above the fold on a counter monitor, versus ~8 tall
                tiles before. */}
            <div className={tiles ? TILE_GRID : 'grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4'}>
              {items.map((m, idx) => {
                const qty = qtyFor(m._id);
                const optioned = hasOptions(m);
                const base = baseDisplayPrice(m);
                const effective = effectivePrice(m);
                const hasOffer = effective < base;
                const colour = categoryColors?.[category] || '#e2e8f0';
                return (
                  <button
                    key={m._id}
                    onClick={() => handleTap(m)}
                    aria-label={`${m.name} — ${rupee(effective)}`}
                    data-layout={tiles ? 'tile' : undefined}
                    className={tiles ? ITEM_TILE : ITEM_CARD}
                    style={tiles ? undefined : { borderLeft: `4px solid ${colour}` }}
                  >
                    {/* Fast-key keycap — visual parity with OrderScreen.jsx:1885-1894
                        (keyboard-only, hidden on touch); this screen has no key
                        listener wired to it yet — it's the same affordance, not
                        yet the same behavior.
                        `hidden md:inline-flex`, NOT `max-md:hidden` — this app's
                        tailwind.config.js extends `screens` with two `raw` entries
                        (rail-v/rail-h), which suppresses `max-*` variant generation
                        entirely (see project_fastpos_shortcut_bar_mobile memory —
                        OrderScreen's own keyboard-hint bar has the identical bug).
                        The mobile-first direction always works regardless. */}
                    {idx < 9 && (
                      <span
                        className="absolute top-1 left-1 z-10 hidden md:inline-flex bg-slate-900 text-white rounded-[4px] text-[10px] font-black leading-none px-1 py-[2px]"
                        style={{ fontFamily: 'monospace' }}
                        aria-hidden="true"
                      >
                        {idx + 1}
                      </span>
                    )}
                    {qty > 0 ? (
                      <span className={`absolute top-1 right-1 z-10 bg-gradient-to-b from-blue-600 to-blue-700 text-white rounded-full text-[11px] font-black min-w-[20px] h-5 items-center justify-center px-1 shadow-md ${optioned ? 'flex' : 'hidden md:flex'}`}>
                        {qty}
                      </span>
                    ) : m.isVeg ? (
                      <span
                        className="absolute top-1.5 right-1.5 z-10 w-2.5 h-2.5 rounded-full border-2 border-white"
                        style={{ backgroundColor: '#22c55e' }}
                        aria-label="Veg"
                      />
                    ) : null}

                    {/* Small thumbnail, not a full-bleed photo — same gate + fallback as
                        OrderScreen.jsx:1915-1946, just sized for a compact row. */}
                    {withMedia && (
                      <div
                        data-testid="menu-tile-media"
                        className={tiles
                          ? 'aspect-[4/3] w-full flex items-center justify-center overflow-hidden'
                          : 'h-11 w-11 shrink-0 rounded-lg flex items-center justify-center overflow-hidden'}
                        style={
                          m.imageUrl
                            ? { backgroundImage: `url(${m.imageUrl})`, backgroundSize: 'cover', backgroundPosition: 'center', backgroundColor: `${colour}22` }
                            : { background: `linear-gradient(135deg, ${colour}33, ${colour}66)` }
                        }
                      >
                        {!m.imageUrl && (
                          <span className={`${tiles ? 'text-[28px]' : 'text-sm'} font-black leading-none select-none`} style={{ color: colour, opacity: 0.55 }} aria-hidden="true">
                            {(m.name || '?').trim().charAt(0).toUpperCase()}
                          </span>
                        )}
                      </div>
                    )}

                    <div className={tiles ? 'min-w-0 w-full px-2.5 pt-2 pb-2.5' : 'min-w-0 flex-1'}>
                    <span className="block w-full line-clamp-2 break-words text-sm font-semibold text-slate-800 leading-tight" title={m.name}>{m.name}</span>
                    {/* Price-override offers (item.offerPrice, baked in server-side) drop the
                        price automatically — same markup as OrderScreen.jsx's hasOffer display
                        (struck-through base + effective price + "offer" tag). Silent/automatic:
                        no offers-rail or badge is added to this grid beyond this per-item price. */}
                    <span className="mt-0.5 flex items-center gap-1 flex-wrap">
                      {hasOffer ? (
                        <>
                          <span className="line-through tabular-nums text-xs text-slate-400 font-medium">{rupee(base)}</span>
                          <span className="text-sm font-black tabular-nums tracking-tight text-orange-600">{rupee(effective)}</span>
                          <span className="inline-flex items-center gap-0.5 bg-orange-100 text-orange-700 rounded px-1 py-0.5 text-[9px] font-black leading-none">
                            <svg className="w-2 h-2" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                              <path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
                              <circle cx="7" cy="7" r="1.5" />
                            </svg>
                            offer
                          </span>
                        </>
                      ) : (
                        <span className="text-sm font-black tabular-nums tracking-tight text-slate-900">{rupee(base)}</span>
                      )}
                    </span>
                    </div>
                    {qty > 0 && !optioned && (
                      <span
                        className={`shrink-0 inline-flex items-center overflow-hidden rounded-lg bg-blue-50 border border-blue-100${tiles ? ' mx-2.5 mb-2.5 -mt-1 self-start' : ''}`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label="Decrease quantity"
                          onClick={(e) => { e.stopPropagation(); decDirect(m._id); }}
                          className="flex h-7 w-7 select-none items-center justify-center text-base font-black text-blue-600"
                        >
                          −
                        </span>
                        <span className="w-5 select-none text-center text-xs font-black tabular-nums text-slate-900">{qty}</span>
                        <span
                          role="button"
                          tabIndex={0}
                          aria-label="Increase quantity"
                          onClick={(e) => { e.stopPropagation(); addDirect(m); }}
                          className="flex h-7 w-7 select-none items-center justify-center text-base font-black text-blue-600"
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
          upsellItems={(upsellEnabled ? pickerItem.upsellItemIds || [] : [])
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
