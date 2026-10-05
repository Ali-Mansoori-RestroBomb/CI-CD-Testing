/**
 * MenuScreen — branding header + visual category rail + search + systematic
 * bento grid + running cart bar.
 *
 * Warm, minimal treatment (Benne-Bros-inspired polish over a bento skeleton):
 *   - A sticky KioskHeader carries the brand + a live cart pill.
 *   - The left rail lists categories as a round photo thumbnail + label; the
 *     active category is marked in the brand accent.
 *   - A search field filters across the whole menu.
 *   - The grid is a *systematic* bento — items group in fives (one 2×2 feature +
 *     four 1×1) with the feature alternating side per group, `grid-flow-dense`.
 *   - Each tile shows its live quantity: a simple item flips to a −/qty/+
 *     stepper once in the cart; a customisable item shows a count badge. The
 *     count bumps (micro-animation) whenever it changes.
 *
 * The card body is tappable (add / open ItemSheet); the stepper's −/+ are real
 * buttons that stop propagation so they adjust quantity without re-triggering
 * the card. Items with `priceVariants`/`modifierGroups` open the ItemSheet via
 * `onCustomize`; the rest add via `onQuickAdd`.
 */
import { useMemo, useState } from 'react';
import KioskHeader from './KioskHeader.jsx';

const FOR_YOU = '__for_you__';

function VegMark({ veg, className = '' }) {
  const color = veg ? 'text-green-600' : 'text-red-600';
  return (
    <svg viewBox="0 0 20 20" className={`shrink-0 ${color} ${className}`} role="img" aria-label={veg ? 'Vegetarian' : 'Non-vegetarian'}>
      <rect x="1.5" y="1.5" width="17" height="17" rx="3" fill="none" stroke="currentColor" strokeWidth="1.8" />
      <circle cx="10" cy="10" r="4.4" fill="currentColor" />
    </svg>
  );
}

function PlusIcon({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
      <path d="M12 5v14M5 12h14" />
    </svg>
  );
}

function MinusIcon({ className = 'h-4 w-4' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" aria-hidden>
      <path d="M5 12h14" />
    </svg>
  );
}

function SearchIcon({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="11" cy="11" r="7" /><path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function BagIcon({ className = 'h-5 w-5' }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 2 4 6v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6l-2-4Z" /><path d="M4 6h16" /><path d="M16 10a4 4 0 0 1-8 0" />
    </svg>
  );
}

/** Fork + knife glyph (Lucide "utensils") — neutral image fallback. */
function DishGlyph({ className = 'h-8 w-8' }) {
  return (
    <svg viewBox="0 0 24 24" className={`text-stone-300 ${className}`} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2" /><path d="M7 2v20" /><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7" />
    </svg>
  );
}

function priceParts(item) {
  if (item.priceVariants?.length) {
    const min = Math.min(...item.priceVariants.map((v) => v.price));
    return { prefix: 'from ', amount: `₹${min}` };
  }
  return { prefix: '', amount: `₹${item.price}` };
}

function isCustomizable(item) {
  return Boolean(item.priceVariants?.length || item.modifierGroups?.length);
}

function itemBadge(item) {
  if (item.badge) return item.badge;
  if (item.isBestseller || item.isPopular || item.isTopSeller) return 'Popular';
  return null;
}

/** Systematic bento: per group of 5, one 2×2 feature; its slot alternates
 *  first/last each group so features zig-zag left↔right for symmetry. */
function isFeature(index) {
  const group = Math.floor(index / 5);
  const pos = index % 5;
  return group % 2 === 0 ? pos === 0 : pos === 4;
}

/** Round category chip: thumbnail (or glyph) + label, brand-marked when active. */
function CategoryChip({ category, image, selected, onClick }) {
  return (
    <button
      type="button"
      data-testid={`kiosk-category-${category}`}
      aria-pressed={selected}
      onClick={onClick}
      className="group flex flex-col items-center gap-2 rounded-2xl px-1.5 py-2.5 text-center transition-colors"
    >
      <span className={`flex h-14 w-14 items-center justify-center overflow-hidden rounded-full bg-stone-100 ring-2 transition-all ${selected ? 'ring-primary-600' : 'ring-transparent group-hover:ring-stone-300'}`}>
        {image ? <img src={image} alt="" loading="lazy" className="h-full w-full object-cover" /> : <DishGlyph className="h-6 w-6" />}
      </span>
      <span className={`line-clamp-2 text-[12.5px] leading-tight tracking-tight ${selected ? 'font-bold text-stone-900' : 'font-medium text-stone-500'}`}>{category}</span>
    </button>
  );
}

function ItemTile({ item, index, qty, onCustomize, onQuickAdd, onDec }) {
  const [failed, setFailed] = useState(false);
  const hasImage = Boolean(item.imageUrl) && !failed;
  const feature = isFeature(index);
  const customizable = isCustomizable(item);
  const price = priceParts(item);
  const badge = itemBadge(item);
  const activate = () => (customizable ? onCustomize(item) : onQuickAdd(item));
  // Photos keep a real shape (4:3, the hero 16:9) instead of filling whatever
  // a fixed 9.75rem row left after the text — that left ~70px of height on a
  // wide tile and cropped dishes to a sliver (Benne Podi Ahmedabad kiosk,
  // 2026-10-02; Fast POS shows the same photos near-square). On the 4-column
  // 3/4-column grids (md+) the hero takes a 2x2 block, its photo filling it.
  const span = feature ? 'col-span-2 md:row-span-2' : 'col-span-1';
  const photoBox = feature
    ? 'relative aspect-[16/9] bg-stone-100 md:aspect-auto md:min-h-[16rem] md:flex-1'
    : 'relative aspect-[4/3] bg-stone-100';
  const stop = (e) => e.stopPropagation();

  return (
    <div
      role="button"
      tabIndex={0}
      data-testid={`kiosk-item-${item._id}`}
      onClick={activate}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(); } }}
      aria-label={`${customizable ? 'Customise' : 'Add'} ${item.name}, ${price.prefix}${price.amount}`}
      className={`group relative flex cursor-pointer flex-col overflow-hidden rounded-[20px] bg-white text-left ring-1 ring-stone-900/[0.07] transition-all duration-200 hover:ring-stone-900/15 active:scale-[0.985] ${span}`}
    >
      <div className={photoBox}>
        {hasImage ? (
          <img src={item.imageUrl} alt={item.name} loading="lazy" onError={() => setFailed(true)} className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div className="absolute inset-0 flex items-center justify-center">
            <DishGlyph className={feature ? 'h-12 w-12' : 'h-8 w-8'} />
          </div>
        )}
        <span className="absolute left-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-md bg-white/95 shadow-sm">
          <VegMark veg={item.isVeg !== false} className="h-3.5 w-3.5" />
        </span>
        {qty > 0 && customizable && (
          <span key={qty} className="absolute right-2.5 top-2.5 flex h-7 min-w-[28px] animate-pill-bump items-center justify-center rounded-full bg-primary-600 px-1.5 text-[13px] font-bold tabular-nums text-white shadow-sm">
            {qty}
          </span>
        )}
        {qty === 0 && badge && (
          <span className="absolute right-2.5 top-2.5 rounded-full bg-primary-600 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-white shadow-sm">{badge}</span>
        )}
      </div>

      <div className="flex flex-col gap-1.5 px-3.5 py-3">
        <p className={`line-clamp-1 font-semibold tracking-tight text-stone-900 ${feature ? 'text-[17px]' : 'text-[15px]'}`}>{item.name}</p>
        {feature && item.description && <p className="line-clamp-1 text-[13px] text-stone-500">{item.description}</p>}
        <div className="mt-0.5 flex items-center justify-between gap-2">
          <p className={`min-w-0 truncate font-semibold tabular-nums tracking-tight text-stone-900 ${feature ? 'text-lg' : 'text-[15px]'}`}>
            {price.prefix && <span className="mr-0.5 text-[11px] font-medium text-stone-400">{price.prefix}</span>}
            {price.amount}
          </p>

          {customizable ? (
            feature ? (
              <span data-testid={`kiosk-item-action-${item._id}`} className="flex min-h-[34px] shrink-0 items-center rounded-full border border-stone-300 bg-white px-3.5 text-[13px] font-semibold text-stone-800 transition-transform group-active:scale-95">
                Customise
              </span>
            ) : (
              <button
                type="button"
                data-testid={`kiosk-item-action-${item._id}`}
                aria-label={`Customise ${item.name}`}
                onClick={(e) => { stop(e); onCustomize(item); }}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-stone-300 bg-white text-stone-800 transition-transform active:scale-90"
              >
                <PlusIcon />
              </button>
            )
          ) : qty > 0 ? (
            <span className="flex items-center gap-1.5" onClick={stop}>
              <button type="button" aria-label={`Remove one ${item.name}`} onClick={() => onDec(item)} className="flex h-9 w-9 items-center justify-center rounded-full border border-stone-300 bg-white text-stone-700 transition-transform active:scale-90">
                <MinusIcon />
              </button>
              <span key={qty} className="w-5 animate-pill-bump text-center text-[15px] font-bold tabular-nums text-stone-900">{qty}</span>
              <button type="button" data-testid={`kiosk-item-action-${item._id}`} aria-label={`Add one ${item.name}`} onClick={() => onQuickAdd(item)} className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-600 text-white shadow-sm transition-transform active:scale-90">
                <PlusIcon />
              </button>
            </span>
          ) : (
            <button type="button" data-testid={`kiosk-item-action-${item._id}`} aria-label={`Add ${item.name}`} onClick={(e) => { stop(e); onQuickAdd(item); }} className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-600 text-white shadow-sm transition-transform active:scale-90">
              <PlusIcon />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export default function MenuScreen({
  restaurant,
  categories,
  itemsByCategory,
  cart,
  onCustomize,
  onQuickAdd,
  onViewCart,
  showSuggestMe = false,
  showYourUsual = false,
  onSuggestMe,
  onYourUsual,
  myOrdersCount = 0,
  onMyOrders,
  curatedItems = [],
  curatedLabel = 'Curated for you',
  onBack,
  orderTypeLabel,
}) {
  const [activeCategory, setActiveCategory] = useState(null);
  const [query, setQuery] = useState('');
  const hasCurated = Array.isArray(curatedItems) && curatedItems.length > 0;
  const onForYou = activeCategory === FOR_YOU || (activeCategory == null && hasCurated);
  const effectiveCategory = onForYou ? FOR_YOU : (categories?.includes(activeCategory) ? activeCategory : categories?.[0]);

  const categoryThumbs = useMemo(() => {
    const map = {};
    (categories || []).forEach((c) => {
      map[c] = (itemsByCategory?.[c] || []).find((it) => it.imageUrl)?.imageUrl || null;
    });
    return map;
  }, [categories, itemsByCategory]);

  // Live per-item quantity (summed across variant lines) for tile counters.
  const qtyByItemId = useMemo(() => {
    const map = {};
    (cart?.items || []).forEach((line) => { map[line.itemId] = (map[line.itemId] || 0) + line.qty; });
    return map;
  }, [cart?.items]);

  const decSimple = (item) => {
    const lineId = `${item._id}||`;
    const line = (cart?.items || []).find((l) => l.lineId === lineId);
    if (line) cart.setQty(lineId, line.qty - 1);
  };

  const q = query.trim().toLowerCase();
  const searching = q.length > 0;
  const items = searching
    ? (categories || []).flatMap((c) => itemsByCategory?.[c] || []).filter((it) => it.name?.toLowerCase().includes(q))
    : onForYou
      ? (curatedItems || [])
      : (effectiveCategory && itemsByCategory?.[effectiveCategory]) || [];
  const headingLabel = searching ? 'Search results' : onForYou ? curatedLabel : effectiveCategory;

  return (
    <div data-testid="kiosk-menu-screen" className="flex h-[100dvh] w-full flex-col overflow-hidden bg-stone-50">
      <KioskHeader restaurant={restaurant} onBack={onBack} orderTypeLabel={orderTypeLabel} onChangeOrderType={onBack} cartCount={cart?.count || 0} onCart={onViewCart} myOrdersCount={myOrdersCount} onMyOrders={onMyOrders} />

      {(showSuggestMe || showYourUsual) && (
        <div data-testid="kiosk-decide-chips" className="flex shrink-0 items-stretch gap-2.5 border-b border-stone-100 bg-white px-3.5 py-3">
          {showSuggestMe && (
            <button
              type="button"
              onClick={() => onSuggestMe?.()}
              className="group inline-flex min-h-[52px] flex-1 select-none items-center justify-center gap-2 rounded-2xl bg-gradient-to-br from-primary-500 to-primary-600 px-4 text-[15px] font-bold text-white shadow-lg shadow-primary-600/30 ring-1 ring-inset ring-white/10 transition-transform duration-100 [touch-action:manipulation] active:scale-[0.97]"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="motion-safe:animate-pulse">
                <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
              </svg>
              Suggest me
            </button>
          )}
          {showYourUsual && (
            <button
              type="button"
              onClick={() => onYourUsual?.()}
              className="inline-flex min-h-[52px] flex-1 select-none items-center justify-center gap-2 rounded-2xl border border-stone-200 bg-white px-4 text-[15px] font-bold text-stone-800 shadow-sm transition-transform duration-100 [touch-action:manipulation] active:scale-[0.97]"
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-primary-600">
                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" />
              </svg>
              Your usual
            </button>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Visual category rail (left) — internal scroll, scrollbar hidden */}
        <nav
          aria-label="Menu categories"
          className="flex w-24 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-stone-200 bg-stone-50 px-1.5 py-4 sm:w-28 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {hasCurated && (
            <button
              type="button"
              data-testid="kiosk-cat-for-you"
              onClick={() => { setQuery(''); setActiveCategory(FOR_YOU); }}
              className="group flex flex-col items-center gap-2 rounded-2xl px-1.5 py-2.5 text-center transition-colors"
            >
              <span className={`flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-primary-500 to-primary-600 text-white ring-2 transition-all ${!searching && onForYou ? 'ring-primary-600' : 'ring-transparent group-hover:ring-stone-300'}`}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="motion-safe:animate-pulse">
                  <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />
                </svg>
              </span>
              <span className={`line-clamp-2 text-[12.5px] leading-tight tracking-tight ${!searching && onForYou ? 'font-bold text-stone-900' : 'font-medium text-stone-500'}`}>For you</span>
            </button>
          )}
          {(categories || []).map((category) => (
            <CategoryChip
              key={category}
              category={category}
              image={categoryThumbs[category]}
              selected={!searching && !onForYou && category === effectiveCategory}
              onClick={() => { setQuery(''); setActiveCategory(category); }}
            />
          ))}
        </nav>

        {/* Right panel: fixed search + internally-scrolling bento over a dot-grid ground */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="pointer-events-none absolute inset-0 z-0" aria-hidden style={{ backgroundImage: 'radial-gradient(rgba(28,25,23,0.05) 1px, transparent 1px)', backgroundSize: '22px 22px', backgroundPosition: 'center' }} />

          {/* Fixed search */}
          <div className="relative z-10 shrink-0 px-5 pt-5 sm:px-8">
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-stone-400"><SearchIcon /></span>
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search the menu"
                aria-label="Search the menu"
                className="h-12 w-full rounded-full border border-stone-200 bg-white pl-12 pr-4 text-[15px] text-stone-900 placeholder:text-stone-400 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
              />
            </div>
          </div>

          {/* Scrolling items — scrollbar hidden */}
          <div className="relative z-10 min-h-0 flex-1 overflow-y-auto px-5 pb-28 pt-4 sm:px-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            <div className="mb-4 flex items-baseline justify-between">
              <h1 className="text-[24px] font-bold tracking-tight text-stone-900">{headingLabel}</h1>
              <span className="text-[13px] tabular-nums text-stone-400">{items.length} item{items.length === 1 ? '' : 's'}</span>
            </div>

            {items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-24 text-center">
                <DishGlyph className="h-10 w-10" />
                <p className="text-[15px] font-medium text-stone-500">No dishes match “{query}”.</p>
              </div>
            ) : (
              <div className="grid grid-flow-dense grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
                {items.map((item, index) => (
                  <ItemTile
                    key={item._id}
                    item={item}
                    index={index}
                    qty={qtyByItemId[item._id] || 0}
                    onCustomize={onCustomize}
                    onQuickAdd={onQuickAdd}
                    onDec={decSimple}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {cart?.count > 0 && (
        <button
          type="button"
          data-testid="kiosk-cart-bar"
          onClick={onViewCart}
          className="fixed inset-x-5 bottom-5 z-30 flex min-h-[60px] items-center justify-between gap-3 rounded-2xl border border-stone-200 bg-white px-4 py-3 shadow-widget transition-transform active:scale-[0.99]"
        >
          <span className="flex items-center gap-2.5 text-stone-700">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-stone-100"><BagIcon /></span>
            <span className="text-[15px] font-medium tabular-nums">
              <span key={cart.count} className="inline-block animate-pill-bump font-bold text-stone-900">{cart.count} item{cart.count === 1 ? '' : 's'}</span> · ₹{cart.total}
            </span>
          </span>
          <span className="rounded-xl bg-primary-600 px-5 py-2.5 text-[15px] font-semibold tracking-tight text-white">View order →</span>
        </button>
      )}
    </div>
  );
}
