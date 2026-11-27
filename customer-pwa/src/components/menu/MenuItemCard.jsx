import { useState, useEffect, useRef } from 'react';
import { SPICE_LABELS } from '../../constants/menu.js';
import { DishInfoLine } from './DishInfo.jsx';

const MAX_VISIBLE_BADGES = 3;
const SIZE_VARIANT_TYPES = ['serving', 'piece', 'portion'];
const UPGRADE_NUDGE_MAX_PCT = 0.3;
const UPGRADE_NUDGE_AUTO_DISMISS_MS = 8000;

function ForkKnifeIcon({ className = 'h-10 w-10 text-amber-400' }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 2v6m0 0v12m0-12h4m-4 0V2" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M8 2c0 1.5 1 3 2 4s2 2 2 4" />
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 2v20m0-20l2 4-2 4 2 4" />
    </svg>
  );
}

function FlameIcon({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M12 23c4.97 0 9-3.58 9-8s-4.03-8-9-8c-1.52 0-2.94.38-4.19 1.04C6.5 7.5 5 9.5 5 12c0 3.58 4.03 8 7 8 1.52 0 2.94-.38 4.19-1.04C17.5 16.5 19 14.5 19 12c0-4.42-4.03-8-7-8-1.52 0-2.94.38-4.19 1.04C6.5 7.5 5 9.5 5 12c0 3.58 4.03 8 7 8z" />
    </svg>
  );
}

function PencilIcon({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
    </svg>
  );
}

/**
 * Single menu item card. Image left, content right. ADD/stepper below content. Badges consolidated; bestseller gradient.
 */
export default function MenuItemCard({
  item,
  effectivePrice,
  basePrice,
  cartQty,
  instructions,
  showVariantSelector,
  selectedVariant,
  dishSummary,
  isSuggested,
  isBestseller,
  orderCount,
  tablePriceZone,
  priceForVariant,
  onAddToCart,
  onSetInstruction,
  onVariantSelect,
  onSeeReviews,
  onViewDetail,
  // Test seam: jsdom reports every box as 0x0, so the measured clip below can
  // never fire there. Only tests pass this.
  descriptionClippedForTest,
  compact = false,
}) {
  const itemId = item._id?.toString?.() ?? item._id;
  const [showInstructions, setShowInstructions] = useState(!!(instructions && instructions.trim()));
  const [badgesExpanded, setBadgesExpanded] = useState(false);
  const descRef = useRef(null);
  const [descClipped, setDescClipped] = useState(false);
  const [addPop, setAddPop] = useState(false);
  const [showUpgradeNudge, setShowUpgradeNudge] = useState(false);
  const upgradeNudgeTimerRef = useRef(null);
  const hasVariants = (item.priceVariants?.length ?? 0) > 0;
  // Legacy zone items carry their AC / non-AC prices AS variants (keys 'ac' /
  // 'non_ac') — those are not sizes, and the table picks between them. Real sizes
  // (pizza 6"/8"/10") are chosen by the customer on every table, AC or not.
  const legacyZoneVariants = (item.priceVariants || []).some((v) => v?.key === 'ac' || v?.key === 'non_ac');
  const showInlineSizes =
    hasVariants &&
    (!item.variantType || SIZE_VARIANT_TYPES.includes(item.variantType)) &&
    !(tablePriceZone && legacyZoneVariants);
  // A size's price on THIS table: the AC price of that size at an AC table. The
  // layout passes the resolver; without one (kiosk, old callers) the plain price.
  const sizePrice = (v) => (priceForVariant ? priceForVariant(v) : v?.price);
  const sizeOption = (v) => (v ? { key: v.key, label: v.label, price: sizePrice(v) } : null);
  // A compact row has no space for the size chips or the upgrade nudge, so a dish with
  // sizes shows plain ADD and hands the choice to ItemDetailSheet. Zone pricing is
  // untouched: showInlineSizes is already false whenever tablePriceZone is set, so a
  // zone-priced dish keeps adding straight to the cart at its zone price.
  const sizesInSheet = compact && showInlineSizes;
  const renderInlineSizes = showInlineSizes && !compact;
  useEffect(() => {
    if (instructions && instructions.trim()) setShowInstructions(true);
  }, [instructions]);
  useEffect(() => {
    return () => {
      if (upgradeNudgeTimerRef.current) clearTimeout(upgradeNudgeTimerRef.current);
    };
  }, []);

  // #309: the description is clamped to two lines (one on a compact row), which
  // hides the rest with no hint that it is there. Whether a given string clips
  // depends on the card's width and the diner's font size, so measure the box
  // rather than guessing from character count: scrollHeight exceeds clientHeight
  // exactly when the clamp is cutting text off.
  useEffect(() => {
    const el = descRef.current;
    if (!el) {
      setDescClipped(false);
      return undefined;
    }
    const measure = () => setDescClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [item.description, compact]);

  const btnAnim = 'transition-transform duration-200 ease-out active:scale-95';
  const isUnavailable = item.isAvailable === false;
  const notAvailableInSlot = item.availableNow === false;
  const canAdd = !isUnavailable && !notAvailableInSlot;
  const formatSlotTime = (at) => {
    if (!at || typeof at !== 'string') return '';
    const [h, m] = at.split(':').map(Number);
    if (h === 0 && m === 0) return '12 AM';
    if (h === 12) return m ? `12:${String(m).padStart(2, '0')} PM` : '12 PM';
    if (h > 12) return `${h - 12}${m ? `:${String(m).padStart(2, '0')}` : ''} PM`;
    return `${h}${m ? `:${String(m).padStart(2, '0')}` : ''} AM`;
  };

  const badgeItems = [];
  if (isUnavailable) badgeItems.push({ key: 'unav', label: 'Unavailable', className: 'bg-red-100 text-red-800' });
  if (notAvailableInSlot)
    badgeItems.push({
      key: 'slot',
      label: item.nextAvailableAt ? `From ${formatSlotTime(item.nextAvailableAt)}` : item.nextAvailableSlot ? `In ${item.nextAvailableSlot}` : 'Available later',
      className: 'bg-amber-100 text-amber-800',
    });
  if (item.isVeg !== false) badgeItems.push({ key: 'veg', label: 'Veg', className: 'bg-green-100 text-green-800' });
  if (item.isVeg === false) badgeItems.push({ key: 'nonveg', label: 'Non-veg', className: 'bg-red-100 text-red-800' });
  if (isBestseller) badgeItems.push({ key: 'bestseller', label: 'Bestseller', gradient: true, orderCount });
  if (item.spiceLevel && item.spiceLevel !== 'none' && SPICE_LABELS[item.spiceLevel])
    badgeItems.push({ key: 'spice', label: SPICE_LABELS[item.spiceLevel], className: 'bg-amber-100 text-amber-800' });
  if (item.isTodaysSpecial) badgeItems.push({ key: 'today', label: "Today's special", className: 'bg-amber-100 text-amber-800' });
  if (item.isChefSpecial) badgeItems.push({ key: 'chef', label: "Chef's special", className: 'bg-primary-100 text-primary-800' });
  if (item.isLimitedTime && item.limitedUntil) {
    const until = new Date(item.limitedUntil);
    const label = isNaN(until.getTime()) ? 'Limited time' : `Until ${until.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}`;
    badgeItems.push({ key: 'lto', label, className: 'bg-violet-100 text-violet-800' });
  }
  if (!isBestseller && orderCount != null && orderCount > 20) badgeItems.push({ key: 'fast', label: 'Selling fast', className: 'bg-orange-100 text-orange-800' });
  if (isSuggested) badgeItems.push({ key: 'suggested', label: 'Highly reordered', className: 'bg-primary-100 text-primary-800' });
  if (item.isCombo) badgeItems.push({ key: 'combo', label: 'Combo', className: 'bg-indigo-100 text-indigo-800' });

  const visibleBadges = badgesExpanded ? badgeItems : badgeItems.slice(0, MAX_VISIBLE_BADGES);
  const overflowCount = badgeItems.length - MAX_VISIBLE_BADGES;

  const effectiveVariantForAdd =
    (selectedVariant ? sizeOption(selectedVariant) : null) ??
    (item.priceVariants?.[0]
      ? sizeOption(item.priceVariants[0])
      : tablePriceZone === 'ac'
        ? { key: 'ac', label: 'AC' }
        : tablePriceZone === 'non_ac'
          ? { key: 'non_ac', label: 'Non-AC' }
          : null);
  const effectiveVariant = showInlineSizes
    ? sizeOption(selectedVariant ?? item.priceVariants?.[0])
    : effectiveVariantForAdd;
  const effectivePriceFromVariant = effectiveVariant?.price ?? effectivePrice;
  const lineTotal = cartQty > 0 ? (effectiveVariant?.price ?? effectivePrice) * cartQty : 0;

  // A card without onViewDetail (older callers) keeps its plain, non-interactive
  // name rather than rendering a button that would throw on tap.
  const openDetail = onViewDetail ? () => onViewDetail(item) : null;

  const handleAddClick = () => {
    if (!canAdd) return;
    if (sizesInSheet) {
      onViewDetail(item);
      return;
    }
    setAddPop(true);
    setTimeout(() => setAddPop(false), 400);
    if (typeof navigator !== 'undefined' && navigator.vibrate) navigator.vibrate(10);
    onAddToCart(item, 1, effectiveVariant?.price, effectiveVariant?.key, effectiveVariant?.label);
  };

  // Size upgrade nudge: when a non-largest size is selected and next size is within 30% of current price
  const variants = item.priceVariants ?? [];
  const currentIdx = effectiveVariant ? variants.findIndex((v) => v.key === effectiveVariant.key) : -1;
  const nextVariant = currentIdx >= 0 && currentIdx < variants.length - 1 ? variants[currentIdx + 1] : null;
  const currentPrice = effectiveVariant?.price ?? 0;
  const upgradeDiff = nextVariant && currentPrice > 0 ? sizePrice(nextVariant) - currentPrice : 0;
  const showNudgeCondition =
    showInlineSizes &&
    nextVariant &&
    currentPrice > 0 &&
    upgradeDiff > 0 &&
    upgradeDiff <= UPGRADE_NUDGE_MAX_PCT * currentPrice;

  useEffect(() => {
    if (!showNudgeCondition) {
      setShowUpgradeNudge(false);
      if (upgradeNudgeTimerRef.current) {
        clearTimeout(upgradeNudgeTimerRef.current);
        upgradeNudgeTimerRef.current = null;
      }
      return;
    }
    setShowUpgradeNudge(true);
    if (upgradeNudgeTimerRef.current) clearTimeout(upgradeNudgeTimerRef.current);
    upgradeNudgeTimerRef.current = setTimeout(() => {
      setShowUpgradeNudge(false);
      upgradeNudgeTimerRef.current = null;
    }, UPGRADE_NUDGE_AUTO_DISMISS_MS);
    return () => {
      if (upgradeNudgeTimerRef.current) clearTimeout(upgradeNudgeTimerRef.current);
    };
  }, [showNudgeCondition, effectiveVariant?.key]);

  const handleSwitchToNextSize = () => {
    if (nextVariant && onVariantSelect) {
      onVariantSelect(itemId, sizeOption(nextVariant));
      setShowUpgradeNudge(false);
      if (upgradeNudgeTimerRef.current) {
        clearTimeout(upgradeNudgeTimerRef.current);
        upgradeNudgeTimerRef.current = null;
      }
    }
  };

  return (
    <div
      className={
        compact
          ? `border-b border-gray-100 px-4 py-3 ${!canAdd ? 'bg-gray-50 opacity-90' : 'bg-white'} ${addPop ? 'cart-add-pop' : ''}`
          : `rounded-xl border border-gray-100 p-4 shadow-sm transition-shadow duration-200 sm:p-5 ${!canAdd ? 'bg-gray-50 opacity-90' : 'bg-white hover:shadow-md'} ${addPop ? 'cart-add-pop' : ''}`
      }
    >
      {/* Compact puts the image on the right (row-reverse keeps the DOM order) so the dish
          name starts at the same x as the section heading, the way Swiggy and Zomato read. */}
      <div className={compact ? 'flex flex-row-reverse gap-3' : 'flex gap-4'}>
        <div
          data-testid="item-media"
          className={
            compact
              ? 'relative h-24 w-24 shrink-0 overflow-hidden rounded-xl max-[359px]:h-20 max-[359px]:w-20'
              : 'relative h-32 w-32 shrink-0 overflow-hidden rounded-xl sm:h-32 sm:w-32'
          }
        >
          {item.imageUrl ? (
            <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-orange-50 to-amber-50">
              <ForkKnifeIcon />
            </div>
          )}
          {/* The whole point of compact: the ADD control rides on the image instead of
              costing its own ~48px row below the content. */}
          {compact && canAdd && (
            <div className="absolute inset-x-1 bottom-1">
              {cartQty > 0 ? (
                <div className="flex items-center justify-between rounded-lg border border-primary-600 bg-white px-1 shadow-sm">
                  <button
                    type="button"
                    onClick={() => onAddToCart(item, -1, effectiveVariant?.price, effectiveVariant?.key, effectiveVariant?.label)}
                    className={`flex h-7 w-6 items-center justify-center text-base font-semibold text-primary-700 ${btnAnim}`}
                    aria-label="Decrease"
                  >
                    −
                  </button>
                  <span className="text-sm font-bold text-primary-700">{cartQty}</span>
                  <button
                    type="button"
                    onClick={() => onAddToCart(item, 1, effectiveVariant?.price, effectiveVariant?.key, effectiveVariant?.label)}
                    className={`flex h-7 w-6 items-center justify-center text-base font-semibold text-primary-700 ${btnAnim}`}
                    aria-label="Increase"
                  >
                    +
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleAddClick}
                  className={`flex w-full items-center justify-center rounded-lg border border-primary-600 bg-white py-1 text-sm font-bold text-primary-700 shadow-sm ${btnAnim} active:scale-95`}
                  aria-label="Add to cart"
                >
                  ADD
                </button>
              )}
            </div>
          )}
        </div>

        {/* Content right */}
        <div className="min-w-0 flex-1">
          {openDetail ? (
            <button
              type="button"
              onClick={openDetail}
              className={`text-left text-base font-semibold sm:text-lg ${isUnavailable ? 'text-gray-600' : 'text-gray-900'}`}
            >
              {item.name}
            </button>
          ) : (
            <span className={`text-base font-semibold sm:text-lg ${isUnavailable ? 'text-gray-600' : 'text-gray-900'}`}>{item.name}</span>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {visibleBadges.map((b) =>
              b.gradient ? (
                <span
                  key={b.key}
                  className="inline-flex items-center gap-0.5 rounded bg-gradient-to-r from-orange-500 to-amber-500 px-1.5 py-0.5 text-xs font-medium text-white"
                >
                  <FlameIcon />
                  Bestseller{b.orderCount > 0 ? ` · ${b.orderCount}+` : ''}
                </span>
              ) : (
                <span key={b.key} className={`rounded px-1.5 py-0.5 text-xs font-medium ${b.className}`}>
                  {b.label}
                </span>
              )
            )}
            {!badgesExpanded && overflowCount > 0 && (
              <button
                type="button"
                onClick={() => setBadgesExpanded(true)}
                className="rounded bg-gray-100 px-1.5 py-0.5 text-xs font-medium text-gray-600 hover:bg-gray-200"
              >
                +{overflowCount}
              </button>
            )}
            {dishSummary?.reviewCount > 0 && (
              <span className="text-xs text-amber-600">
                ⭐ {dishSummary.avgStars} ({dishSummary.reviewCount})
              </span>
            )}
          </div>
          {item.description && (
            <>
              <p
                ref={descRef}
                className={`mt-1 text-sm text-gray-500 ${compact ? 'line-clamp-1 sm:line-clamp-2' : 'line-clamp-2'}`}
              >
                {item.description}
              </p>
              {(descriptionClippedForTest ?? descClipped) && openDetail && (
                <button
                  type="button"
                  onClick={openDetail}
                  className="mt-0.5 text-xs font-medium text-primary-600 hover:underline"
                >
                  Read more
                </button>
              )}
            </>
          )}
          <DishInfoLine item={item} />

          {renderInlineSizes ? (
            <>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {item.priceVariants.map((v) => {
                  const isSelected = (effectiveVariant?.key ?? item.priceVariants[0].key) === v.key;
                  return (
                    <button
                      key={v.key}
                      type="button"
                      onClick={() => onVariantSelect && onVariantSelect(itemId, sizeOption(v))}
                      className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-all duration-200 active:scale-95 ${
                        isSelected ? 'border-primary-600 bg-primary-50 text-primary-700 ring-1 ring-primary-200' : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400'
                      }`}
                    >
                      {v.label} ₹{sizePrice(v)}
                    </button>
                  );
                })}
              </div>
              {showUpgradeNudge && nextVariant && (
                <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
                  <span className="text-amber-900">
                    Upgrade to {nextVariant.label} for just ₹{upgradeDiff} more
                  </span>
                  <button
                    type="button"
                    onClick={handleSwitchToNextSize}
                    className="font-semibold text-primary-600 hover:underline"
                  >
                    Switch →
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Price: show base struck-through + offerPrice when active */}
              {(() => {
                const hasOffer = basePrice != null && basePrice > effectivePrice;
                return (
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {hasOffer ? (
                      <>
                        <span className="line-through text-sm text-gray-400 font-medium">₹{basePrice}</span>
                        <span className="font-bold text-orange-600">₹{effectivePrice}</span>
                        {/* Happy-hour tag — inline SVG */}
                        <span className="inline-flex items-center gap-0.5 rounded bg-orange-100 px-1.5 py-0.5 text-xs font-semibold text-orange-700">
                          <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                            <path d="M20.59 13.41 13.42 20.6a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82Z" />
                            <circle cx="7" cy="7" r="1.5" />
                          </svg>
                          offer
                        </span>
                      </>
                    ) : (
                      <span className="font-semibold text-gray-900">
                        ₹{sizesInSheet ? Math.min(...item.priceVariants.map((v) => sizePrice(v))) : effectivePrice}
                        {sizesInSheet && <span className="text-xs font-normal text-gray-500"> onwards</span>}
                        {item.priceVariants?.length > 0 && tablePriceZone === 'ac' && <span className="text-xs text-gray-500"> (AC)</span>}
                        {item.priceVariants?.length > 0 && tablePriceZone === 'non_ac' && <span className="text-xs text-gray-500"> (Non-AC)</span>}
                        {item.isCombo && Number(item.comboSavings) > 0 && (
                          <span className="ml-2 text-xs font-semibold text-green-600">Save ₹{item.comboSavings}</span>
                        )}
                      </span>
                    )}
                  </div>
                );
              })()}
              {item.priceVariants?.length > 0 && showVariantSelector && (
                <div className="mt-2">
                  <p className="text-xs font-medium text-gray-600">Choose option:</p>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {item.priceVariants.map((v) => {
                      const isSelected = (selectedVariant?.key ?? item.priceVariants[0].key) === v.key;
                      return (
                        <button
                          key={v.key}
                          type="button"
                          onClick={() => onVariantSelect(itemId, sizeOption(v))}
                          className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-all duration-200 active:scale-95 ${
                            isSelected ? 'border-primary-600 bg-primary-50 text-primary-700 ring-1 ring-primary-200' : 'border-gray-300 bg-white text-gray-700 hover:border-gray-400'
                          }`}
                        >
                          {v.label} — ₹{sizePrice(v)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </>
          )}

          {/* ADD button or stepper — full width below content. Compact renders this on
              the image instead; see the media block above. */}
          {!compact && (
          <div className="mt-3">
            {cartQty > 0 && canAdd ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50 px-2 py-1.5">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onAddToCart(item, -1, effectiveVariant?.price, effectiveVariant?.key, effectiveVariant?.label)}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-gray-300 text-base font-medium text-gray-700 ${btnAnim} hover:bg-gray-100`}
                    aria-label="Decrease"
                  >
                    −
                  </button>
                  <span className="min-w-[1.25rem] text-center text-sm font-semibold">{cartQty}</span>
                  <button
                    type="button"
                    onClick={() => onAddToCart(item, 1, effectiveVariant?.price, effectiveVariant?.key, effectiveVariant?.label)}
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-600 text-base font-medium text-white ${btnAnim} hover:bg-primary-700 active:scale-95`}
                    aria-label="Increase"
                  >
                    +
                  </button>
                </div>
                <span className="text-sm font-semibold text-gray-900">₹{lineTotal}</span>
              </div>
            ) : (
              canAdd && (
                <button
                  type="button"
                  onClick={handleAddClick}
                  className={`flex w-full items-center justify-center gap-2 rounded-xl border border-primary-600 bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm ${btnAnim} hover:bg-primary-700 active:scale-95`}
                  aria-label="Add to cart"
                >
                  {showInlineSizes ? `+ Add · ₹${effectivePriceFromVariant}` : `ADD ₹${effectivePrice}`}
                </button>
              )
            )}
          </div>
          )}

          {/* Reviews / View / note footer — another ~40px row a compact card cannot
              afford. Tapping the row opens the sheet, which carries all three. */}
          {!compact && (
          <div className="mt-2 flex items-center gap-2">
            {dishSummary?.reviewCount > 0 && (
              <button type="button" onClick={() => onSeeReviews(item, dishSummary)} className="text-xs font-medium text-primary-600 hover:underline">
                See reviews
              </button>
            )}
            {openDetail && (
              <button type="button" onClick={openDetail} className="text-xs font-medium text-primary-600 hover:underline">
                View details
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowInstructions(true)}
              className="ml-auto flex h-8 w-8 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 hover:text-primary-600"
              aria-label="Add note"
            >
              <PencilIcon />
            </button>
          </div>
          )}
        </div>
      </div>

      {!compact && showInstructions && (
        <div className="mt-3">
          <input
            type="text"
            placeholder="Add instructions (optional)"
            value={instructions}
            onChange={(e) => onSetInstruction(item._id, e.target.value)}
            onBlur={() => !(instructions && instructions.trim()) && setShowInstructions(false)}
            autoFocus
            className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-500/20"
          />
        </div>
      )}
    </div>
  );
}
