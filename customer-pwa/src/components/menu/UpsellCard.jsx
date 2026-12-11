import { useEffect, useMemo } from 'react';

const UPSELL_AUTO_DISMISS_MS = 8000;

function getTimeOfDay() {
  const h = new Date().getHours();
  if (h < 11) return 'morning';
  if (h < 15) return 'lunch';
  if (h < 18) return 'snack';
  return 'dinner';
}

function getUpsellHeading(
  triggerItemName,
  triggerItemSpiceLevel,
  topSuggestion,
  moodSelected,
  aggressiveness,
  orderCountLastHour,
  pairingStrength,
  isReturningCustomer,
  usualHistoryIds
) {
  const suggest = topSuggestion?.name ?? 'this';
  const price = topSuggestion?.price ?? 0;
  const trigger = triggerItemName ?? 'your order';
  const N = orderCountLastHour ?? 0;

  if (isReturningCustomer && topSuggestion && usualHistoryIds?.has?.(topSuggestion.menuItemId?.toString?.() ?? topSuggestion.menuItemId)) {
    return `You loved ${suggest} last time — want it again?`;
  }
  const isCooling = topSuggestion?.courseOrder === 5;
  if ((triggerItemSpiceLevel === 'hot' || triggerItemSpiceLevel === 'medium') && isCooling) {
    return `That's spicy 🌶️ — cool down with ${suggest}?`;
  }
  if (N >= 3 && pairingStrength === 'popular') {
    return `${N} people ordered ${suggest} with their ${trigger} in the last hour 🔥`;
  }
  if (pairingStrength === 'slow_mover') {
    const tod = getTimeOfDay();
    if (tod === 'morning') return `Chef's morning pick — add ${suggest}?`;
    if (tod === 'lunch') return `Chef's lunch pick — try ${suggest}?`;
    if (tod === 'snack') return `Chef's pick — try ${suggest}?`;
    return `Tonight's special — try ${suggest}?`;
  }
  if (moodSelected === 'comfort_food') return `For your comfort vibes, add ${suggest}?`;
  if (moodSelected === 'light_easy') return `Keeping it light? ${suggest} is a perfect pairing`;
  if (moodSelected === 'adventurous') return `Feeling adventurous? Try ${suggest} with your ${trigger}`;
  if (moodSelected === 'celebratory') return `Make it special 🎉 — add ${suggest}?`;
  if (moodSelected === 'quick_bite') return `Quick add — ${suggest} for just ₹${price}?`;
  if (aggressiveness === 'active') return `Before you continue — grab ${suggest}?`;

  const tod = getTimeOfDay();
  if (tod === 'morning') return `Perfect morning combo — add ${suggest}?`;
  if (tod === 'lunch') return `Complete your lunch — add ${suggest}?`;
  if (tod === 'snack') return `Evening treat? Add ${suggest}`;
  return `Complete your dinner — add ${suggest}?`;
}

export const BADGE_STYLES = {
  lto: { label: '⏰ Today Only', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  todaysSpecial: { label: "⭐ Today's Special", className: 'bg-green-100 text-green-800 border-green-200' },
  chefSpecial: { label: "👨‍🍳 Chef's Pick", className: 'bg-purple-100 text-purple-800 border-purple-200' },
  popular: { label: '🔥 Popular', className: 'bg-red-100 text-red-800 border-red-200' },
  trending: { label: '📈 Trending', className: 'bg-amber-100 text-amber-800 border-amber-200' },
  recommended: { label: '✨ Recommended', className: 'bg-blue-100 text-blue-800 border-blue-200' },
};

export function getItemBadge(item) {
  const now = new Date();
  if (item.isLimitedTime && item.limitedUntil && new Date(item.limitedUntil) > now) return BADGE_STYLES.lto;
  if (item.isTodaysSpecial) return BADGE_STYLES.todaysSpecial;
  if (item.isChefSpecial) return BADGE_STYLES.chefSpecial;
  if (item.pairingStrength === 'popular') return BADGE_STYLES.popular;
  if (item.pairingStrength === 'trending') return BADGE_STYLES.trending;
  if (item.pairingStrength === 'slow_mover') return BADGE_STYLES.recommended;
  return null;
}

function ItemBadge({ item }) {
  const badge = getItemBadge(item);
  if (!badge) return null;
  return (
    <span
      className={`absolute left-2 top-2 rounded-full border px-2 py-0.5 text-[10px] font-medium ${badge.className}`}
    >
      {badge.label}
    </span>
  );
}

function passesVegFilter(item, vegFilter) {
  if (vegFilter === 'all') return true;
  if (vegFilter === 'veg') return item.isVeg !== false;
  if (vegFilter === 'non_veg') return item.isVeg === false;
  if (vegFilter === 'jain') return item.isJain === true;
  if (vegFilter === 'vegan') return item.isVegan === true;
  return true;
}

export default function UpsellCard({
  triggerItemName,
  triggerItemSpiceLevel,
  suggestions = [],
  onAdd,
  onDismiss,
  aggressiveness = 'moderate',
  moodSelected = null,
  isReturningCustomer = false,
  usualHistoryIds = new Set(),
  vegFilter = 'all',
}) {
  useEffect(() => {
    if (suggestions.length === 0) return;
    const t = setTimeout(() => onDismiss(), UPSELL_AUTO_DISMISS_MS);
    return () => clearTimeout(t);
  }, [suggestions.length, onDismiss]);

  const topSuggestion = suggestions[0];
  const heading = useMemo(
    () =>
      getUpsellHeading(
        triggerItemName,
        triggerItemSpiceLevel,
        topSuggestion,
        moodSelected,
        aggressiveness,
        topSuggestion?.orderCountLastHour,
        topSuggestion?.pairingStrength,
        isReturningCustomer,
        usualHistoryIds
      ),
    [
      triggerItemName,
      triggerItemSpiceLevel,
      topSuggestion?.name,
      topSuggestion?.price,
      topSuggestion?.courseOrder,
      topSuggestion?.orderCountLastHour,
      topSuggestion?.pairingStrength,
      moodSelected,
      aggressiveness,
      isReturningCustomer,
      usualHistoryIds,
    ]
  );

  const allVegForFilter =
    vegFilter !== 'all' && suggestions.length > 0 && suggestions.every((s) => passesVegFilter(s, vegFilter));
  const vegLabel =
    vegFilter === 'veg'
      ? 'All vegetarian options for you'
      : vegFilter === 'non_veg'
        ? 'All non-veg options for you'
        : vegFilter === 'jain'
          ? 'All Jain options for you'
          : vegFilter === 'vegan'
            ? 'All vegan options for you'
            : '';

  if (!suggestions.length) return null;

  return (
    <div
      className="cinematic-enter fixed inset-x-0 bottom-0 z-40 rounded-t-2xl border-t border-gray-200 bg-white shadow-lg"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
      role="dialog"
      aria-label="Suggested add-ons"
    >
      <div className="p-4">
        <p className="mb-3 text-sm font-semibold text-gray-900">{heading}</p>
        {allVegForFilter && vegLabel && (
          <p className="mb-2 text-xs text-gray-600">🟢 {vegLabel}</p>
        )}
        <div className="flex gap-3 overflow-x-auto pb-2">
          {suggestions.slice(0, 3).map((item) => {
            const itemId = item.menuItemId?.toString?.() ?? item.menuItemId;
            const hadBefore = usualHistoryIds?.has?.(itemId);
            const orderCountLastHour = item.orderCountLastHour ?? 0;

            return (
              <div
                key={itemId}
                className="flex w-[140px] shrink-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-gray-50"
              >
                <div className="relative aspect-[3/2] w-full bg-gray-100">
                  {item.imageUrl ? (
                    <img src={item.imageUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-2xl">🍽️</div>
                  )}
                  <ItemBadge item={item} />
                </div>
                <div className="p-2">
                  <p className="line-clamp-2 text-sm font-medium text-gray-900">{item.name}</p>
                  {hadBefore && (
                    <p className="mt-0.5 text-[10px] text-gray-500">You&apos;ve had this before ✓</p>
                  )}
                  {orderCountLastHour >= 3 && (
                    <p className="mt-0.5 text-[10px] text-gray-500">{orderCountLastHour} orders this hour</p>
                  )}
                  <p className="mt-0.5 text-xs font-semibold text-gray-700">₹{item.price}</p>
                  <button
                    type="button"
                    onClick={() => onAdd(item, 'upsell')}
                    className="mt-2 w-full rounded-lg bg-primary-600 px-2 py-1.5 text-xs font-semibold text-white active:scale-95"
                  >
                    + Add
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="mt-3 w-full rounded-lg border border-gray-300 py-2 text-sm font-medium text-gray-600"
        >
          No thanks
        </button>
      </div>
    </div>
  );
}
