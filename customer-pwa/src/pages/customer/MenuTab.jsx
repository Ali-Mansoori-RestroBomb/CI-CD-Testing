import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { RECOMMENDED_CATEGORY, ALL_CATEGORY, getCafeCategoryPriority, getCafeCategoryDisplayLabel } from '../../constants/menu.js';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import { offerCartLines } from '../../utils/offerToCart.js';
import { sortMenuCategories } from '../../utils/categoryOrder.js';

const CATEGORY_PRIORITY = {
  starter: 1, starters: 1, appetizer: 1, appetizers: 1, snacks: 1,
  soup: 2, soups: 2, salad: 2, salads: 2,
  'main course': 3, main: 3, mains: 3, curry: 3, curries: 3,
  biryani: 4, rice: 4, pulao: 4,
  bread: 5, breads: 5, roti: 5, naan: 5,
  side: 6, sides: 6, accompaniments: 6, raita: 6,
  chinese: 7, 'indo-chinese': 7, pizza: 7, pasta: 7,
  dessert: 8, desserts: 8, sweet: 8, sweets: 8, mithai: 8,
  beverage: 9, beverages: 9, drink: 9, drinks: 9, juice: 9, shakes: 9, mocktail: 9, mocktails: 9,
  'ice cream': 10, kulfi: 10,
};

function getCategoryPriority(cat) {
  const lower = (cat || '').trim().toLowerCase();
  if (CATEGORY_PRIORITY[lower] !== undefined) return CATEGORY_PRIORITY[lower];
  for (const [key, priority] of Object.entries(CATEGORY_PRIORITY)) {
    if (lower.includes(key)) return priority;
  }
  return 50;
}

function applyPrimacyRecency(items, bestsellerIds) {
  if (!bestsellerIds?.size || items.length < 3) return items;
  const result = [...items];
  const bsItems = result.filter((i) => bestsellerIds.has(String(i._id)));
  if (bsItems.length === 0) return result;
  const first = bsItems[0];
  result.splice(result.indexOf(first), 1);
  result.unshift(first);
  if (bsItems.length > 1) {
    const last = bsItems[1];
    result.splice(result.indexOf(last), 1);
    result.push(last);
  }
  return result;
}
import MenuHeader from '../../components/menu/MenuHeader.jsx';
import MenuHeaderCompact from '../../components/menu/MenuHeaderCompact.jsx';
import SmartBar from '../../components/menu/SmartBar.jsx';
import BannerCarousel from '../../components/menu/BannerCarousel.jsx';
import GroupOrderBanner from '../../components/menu/GroupOrderBanner.jsx';
import MenuItemCard from '../../components/menu/MenuItemCard.jsx';
import CategoryIconGrid from '../../components/menu/CategoryIconGrid.jsx';
import CuratedSection from '../../components/menu/CuratedSection.jsx';
import OffersStrip from '../../components/menu/OffersStrip.jsx';
import MenuComingSoon from '../../components/MenuComingSoon.jsx';

export default function MenuTab() {
  const navigate = useNavigate();
  const ctx = useCustomerSession();
  const {
    deliveryOnly,
    tableInfo,
    menu,
    error,
    setError,
    menuSearchQuery,
    setMenuSearchQuery,
    restaurantName,
    restaurantRating,
    welcomeBackName,
    activeCategory,
    setActiveCategory,
    vegFilter,
    setVegFilter,
    cart,
    instructions,
    customerSuggestions,
    dishSummaryMap,
    suggestionIds,
    tablePriceZone,
    showVariantSelector,
    getVariantPrice,
    getShowVariantSelectorForItem,
    getEffectiveZoneForItem,
    selectedVariantByItem,
    setReviewModalDish,
    setSelectedItemDetail,
    setDetailSheetQty,
    addToCart,
    setCartInstruction,
    handleVariantSelect,
    getEffectivePrice,
    getBasePrice,
    isGroupOrder,
    isGroupStarter,
    joinCode,
    copyJoinLink,
    handleLeaveGroup,
    groupMemberCount,
    bestsellers,
    aiEnabled,
    menuChatMessages,
    menuChatLoading,
    sendMessage,
    smartBarNudge,
    setSmartBarNudge,
    smartBarExpanded,
    setSmartBarExpanded,
    menuChatInput,
    setMenuChatInput,
    suggestedItems,
    upsellItems = [],
    usualHistory,
    usualLoading,
    handleOrderUsual,
    customerName,
    isCounter = false,
    comboTemplates = [],
    setComboBuilderTemplate = () => {},
    menuOffers = [],
    setOfferCode,
    setOfferId,
    sessionBasePath = '',
    registerCategoryJump,
  } = ctx;

  const isOpen = menu?.isOpen !== false; // treat undefined as open (legacy payloads)
  const opensAt = menu?.opensAt ?? null;

  const allItems = menu?.items || [];
  /** Merge partial suggestion objects with full menu row so ItemDetailSheet always gets modifierGroups / priceVariants. */
  const resolveItemForDetail = useCallback(
    (raw) => {
      if (!raw) return raw;
      const id = raw._id?.toString?.() ?? raw.menuItemId?.toString?.() ?? raw.menuItemId ?? raw._id;
      if (id == null) return raw;
      const full = allItems.find((m) => String(m._id) === String(id));
      if (!full) return raw;
      return { ...full, ...raw, _id: full._id };
    },
    [allItems]
  );
  const searchLower = (menuSearchQuery || '').trim().toLowerCase();
  const itemsFilteredBySearch =
    searchLower === ''
      ? allItems
      : allItems.filter(
          (item) =>
            (item.name && item.name.toLowerCase().includes(searchLower)) ||
            (item.description && item.description.toLowerCase().includes(searchLower))
        );
  const itemsFilteredByVeg =
    vegFilter === 'all'
      ? itemsFilteredBySearch
      : vegFilter === 'veg'
        ? itemsFilteredBySearch.filter((item) => item.isVeg !== false)
        : vegFilter === 'non_veg'
          ? itemsFilteredBySearch.filter((item) => item.isVeg === false)
          : vegFilter === 'jain'
            ? itemsFilteredBySearch.filter((item) => item.isJain === true)
            : vegFilter === 'vegan'
              ? itemsFilteredBySearch.filter((item) => item.isVegan === true)
              : itemsFilteredBySearch.filter((item) => item.isVeg === false);
  const itemsByCategory = useMemo(
    () =>
      itemsFilteredByVeg.reduce((acc, item) => {
        (acc[item.category] = acc[item.category] || []).push(item);
        return acc;
      }, {}),
    [itemsFilteredByVeg]
  );
  const segment = menu?.segment;
  /** flags.compactMenuRows — Swiggy/Zomato row geometry. Off unless the store opted in. */
  const compactRows = menu?.settings?.compactMenuRows === true;
  /** Compact rows carry their own bottom divider, so the 20px list gap would double-space them. */
  const itemListClass = compactRows ? '' : 'space-y-5';
  const isCafe = segment === 'cafe';
  /**
   * The owner's own arrangement (settings.categoryOrder) wins; with none set
   * the built-in heuristic runs exactly as before, so no other outlet moves.
   */
  const ownerCategoryOrder = menu?.settings?.categoryOrder;
  const categoryKeys = useMemo(
    () =>
      sortMenuCategories(Object.keys(itemsByCategory), {
        ownerOrder: ownerCategoryOrder,
        priority: isCafe ? getCafeCategoryPriority : getCategoryPriority,
      }),
    [itemsByCategory, isCafe, ownerCategoryOrder]
  );

  const mealGap = useMemo(() => {
    if (cart.length === 0) return null;
    const menuItems = allItems;
    const cartCourses = new Set(
      cart.map((c) => {
        const fi = menuItems.find((i) => String(i._id) === String(c.menuItemId));
        return fi?.courseOrder;
      }).filter(Boolean)
    );
    const hasMains = [2, 3, 4].some((c) => cartCourses.has(c));
    const hasBeverage = cartCourses.has(5);
    const hasStarter = cartCourses.has(1);
    if (hasMains && !hasBeverage) {
      const beverageCat =
        categoryKeys.find((k) => /beverage|drink|juice|tea|coffee|mocktail|cold|hot\s*drink/.test(k.toLowerCase())) ||
        categoryKeys.find((k) => (itemsByCategory[k] || []).some((item) => item.courseOrder === 5));
      return beverageCat
        ? { message: 'Add a drink to complete your meal 🥤', category: beverageCat }
        : { message: 'Add a drink to complete your meal 🥤', category: categoryKeys[0] || 'Beverages' };
    }
    if (hasMains && !hasStarter && cart.length === 1) return null;
    return null;
  }, [cart, allItems, categoryKeys, itemsByCategory]);

  const scrollToCategory = useCallback(
    (category) => {
      setActiveCategory(ALL_CATEGORY);
      const id = `section-${String(category).replace(/\s+/g, '-')}`;
      const scrollToEl = () => {
        const el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
      requestAnimationFrame(() => {
        setTimeout(scrollToEl, 150);
      });
    },
    [setActiveCategory]
  );

  /**
   * The bottom bar that opens the category sheet lives in CustomerSessionLayout, but the
   * category list and the scroll live here. Publish both up rather than duplicating the
   * veg filter and the priority comparator in the layout.
   */
  useEffect(() => {
    if (typeof registerCategoryJump !== 'function') return undefined;
    registerCategoryJump({
      categories: categoryKeys.map((cat) => ({
        key: cat,
        label: isCafe ? getCafeCategoryDisplayLabel(cat) : cat,
        count: (itemsByCategory[cat] || []).length,
      })),
      jumpTo: scrollToCategory,
    });
    return () => registerCategoryJump(null);
  }, [registerCategoryJump, categoryKeys, itemsByCategory, isCafe, scrollToCategory]);

  const todaysSpecials = useMemo(
    () => itemsFilteredByVeg.filter((item) => item.isTodaysSpecial),
    [itemsFilteredByVeg]
  );
  const chefSpecials = useMemo(
    () => itemsFilteredByVeg.filter((item) => item.isChefSpecial),
    [itemsFilteredByVeg]
  );
  const ltoItems = useMemo(() => {
    const now = new Date();
    return itemsFilteredByVeg.filter(
      (item) => item.isLimitedTime && item.limitedUntil && new Date(item.limitedUntil) > now && item.isAvailable !== false
    );
  }, [itemsFilteredByVeg]);

  const bestsellerMap = useMemo(() => {
    const map = new Map();
    (bestsellers || []).forEach((b) => {
      const id = (b.menuItemId ?? b._id)?.toString?.();
      if (id) map.set(id, b);
    });
    return map;
  }, [bestsellers]);

  const curatedItems = useMemo(() => {
    const seen = new Set();
    const out = [];
    (customerSuggestions || []).forEach((s) => {
      const id = (s._id ?? s.menuItemId)?.toString?.();
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push({ ...s, _id: s._id ?? s.menuItemId, orderCount: bestsellerMap.get(id)?.orderCount, avgRating: s.avgRating ?? bestsellerMap.get(id)?.avgRating });
      }
    });
    (bestsellers || []).forEach((b) => {
      const id = (b.menuItemId ?? b._id)?.toString?.();
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push({ ...b, _id: b.menuItemId ?? b._id, menuItemId: b.menuItemId ?? b._id });
      }
    });
    chefSpecials.forEach((item) => {
      const id = item._id?.toString?.() ?? item._id;
      if (id && !seen.has(id)) {
        seen.add(id);
        const b = bestsellerMap.get(id);
        out.push({ ...item, orderCount: b?.orderCount, avgRating: item.avgRating ?? b?.avgRating });
      }
    });
    todaysSpecials.forEach((item) => {
      const id = item._id?.toString?.() ?? item._id;
      if (id && !seen.has(id)) {
        seen.add(id);
        const b = bestsellerMap.get(id);
        out.push({ ...item, orderCount: b?.orderCount, avgRating: item.avgRating ?? b?.avgRating });
      }
    });
    ltoItems.forEach((item) => {
      const id = item._id?.toString?.() ?? item._id;
      if (id && !seen.has(id)) {
        seen.add(id);
        const b = bestsellerMap.get(id);
        out.push({ ...item, orderCount: b?.orderCount, avgRating: item.avgRating ?? b?.avgRating });
      }
    });
    return out;
  }, [customerSuggestions, bestsellers, chefSpecials, todaysSpecials, ltoItems, bestsellerMap]);

  const itemsByCategorySorted = useMemo(() => {
    const sorted = {};
    const bestsellerIds = new Set([...bestsellerMap.keys()]);
    Object.keys(itemsByCategory).forEach((cat) => {
      const items = itemsByCategory[cat];
      const withMeta = items.map((item) => ({
        item,
        id: item._id?.toString?.() ?? item._id,
        bestseller: bestsellerMap.get(item._id?.toString?.() ?? item._id),
        price: getEffectivePrice(item),
      }));
      withMeta.sort((a, b) => {
        const aUnavail = a.item.isAvailable === false ? 1 : 0;
        const bUnavail = b.item.isAvailable === false ? 1 : 0;
        if (aUnavail !== bUnavail) return aUnavail - bUnavail;
        const aBest = a.bestseller ? 1 : 0;
        const bBest = b.bestseller ? 1 : 0;
        if (bBest !== aBest) return bBest - aBest;
        return (b.price ?? 0) - (a.price ?? 0);
      });
      let list = withMeta.map((x) => x.item);
      sorted[cat] = applyPrimacyRecency(list, bestsellerIds);
    });
    return sorted;
  }, [itemsByCategory, bestsellerMap, getEffectivePrice]);

  const mustTryItems = useMemo(() => {
    const seen = new Set();
    const out = [];
    [...todaysSpecials, ...chefSpecials].forEach((item) => {
      const id = item._id?.toString?.() ?? item._id;
      if (id && !seen.has(id)) {
        seen.add(id);
        out.push(item);
      }
    });
    return out;
  }, [todaysSpecials, chefSpecials]);

  const recommendedFilteredBySearch =
    activeCategory === RECOMMENDED_CATEGORY && searchLower
      ? customerSuggestions.filter(
          (s) =>
            (s.name && s.name.toLowerCase().includes(searchLower)) ||
            (s.description && s.description.toLowerCase().includes(searchLower))
        )
      : customerSuggestions;

  useEffect(() => {
    const validKeys = categoryKeys.length > 0 ? [ALL_CATEGORY, ...categoryKeys] : [];
    if (customerSuggestions.length > 0) validKeys.push(RECOMMENDED_CATEGORY);
    if (validKeys.length === 0) {
      setActiveCategory('');
      return;
    }
    setActiveCategory((prev) => {
      if (!prev || !validKeys.includes(prev)) return validKeys[0];
      return prev;
    });
  }, [menu?.items, menuSearchQuery, customerSuggestions.length, vegFilter]);

  const handleVariantSelectLocal = (itemId, variant) => {
    handleVariantSelect(itemId, variant);
  };

  /**
   * Take an offer. A combo drops its whole set in the cart at once — the set is
   * what unlocks the price, and resolveAutoCombos discounts it server-side at
   * checkout without anything being "applied". We stay on the menu afterwards:
   * the cart strip appears with the new count, same as adding from a dish card.
   */
  const handleAddOffer = useCallback(
    (offer) => {
      offerCartLines(offer, allItems).forEach(({ item, qty }) =>
        addToCart(item, qty, undefined, undefined, undefined, 'offer_strip')
      );
    },
    [allItems, addToCart]
  );

  /**
   * A promo code is the one card that isn't an add — apply it and show the cart.
   *
   * Unless the cart is empty, which is the common case here: the strip is the first
   * thing on the page, so a code often gets tapped before any food. CartPage
   * short-circuits an empty cart to "Nothing here yet", and landing there reads as
   * the tap having failed. The code is set either way and shows as applied the
   * moment a dish goes in, so an empty cart just stays on the menu.
   */
  const handleApplyCode = useCallback(
    (offer) => {
      if (offer?.code) {
        setOfferCode?.(offer.code);
        setOfferId?.(null);
      } else if (offer?.id) {
        setOfferId?.(offer.id);
        setOfferCode?.('');
      }
      if (cart.length > 0) navigate(sessionBasePath ? `${sessionBasePath}/cart` : 'cart');
    },
    [cart.length, navigate, sessionBasePath, setOfferCode, setOfferId]
  );

  const sentinelRef = useRef(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const [expandedCategories, setExpandedCategories] = useState({});
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setIsScrolled(!entry.isIntersecting),
      { threshold: 0, rootMargin: '-1px 0px 0px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const activeCategoryRef = useRef(activeCategory);
  useEffect(() => { activeCategoryRef.current = activeCategory; }, [activeCategory]);

  useEffect(() => {
    const nodes = document.querySelectorAll('[data-section-category]');
    if (nodes.length === 0) return;
    const stickyEl = document.querySelector('[data-sticky-header]');
    const stickyH = stickyEl?.offsetHeight || 120;
    const observer = new IntersectionObserver(
      (entries) => {
        if (activeCategoryRef.current === ALL_CATEGORY) return;
        entries.forEach((entry) => {
          if (entry.intersectionRatio >= 0.2) {
            const cat = entry.target.getAttribute('data-section-category');
            if (cat) setActiveCategory(cat);
          }
        });
      },
      { threshold: [0, 0.2, 0.5], rootMargin: `-${stickyH}px 0px -60% 0px` }
    );
    nodes.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [categoryKeys.length, isScrolled]);

  /**
   * A category tap switches the menu to show only that category, so the section
   * to scroll to only exists AFTER React re-renders. The old code scrolled on
   * tap: the first tap happened to find the section in the full list, and
   * every later tap found nothing and left the customer at the top (Dec 2026).
   * So a tap records where to go, and the effect below scrolls once the new
   * view is on screen. `n` makes tapping the same category twice scroll again.
   */
  const [jumpTarget, setJumpTarget] = useState(null);
  const handleCategoryChange = useCallback(
    (cat) => {
      setActiveCategory(cat);
      if (cat && cat !== ALL_CATEGORY && cat !== RECOMMENDED_CATEGORY) {
        setJumpTarget((prev) => ({ cat, n: (prev?.n || 0) + 1 }));
      }
    },
    [setActiveCategory]
  );
  useEffect(() => {
    if (!jumpTarget) return;
    const el = document.getElementById(`section-${jumpTarget.cat.replace(/\s+/g, '-')}`);
    if (!el) return;
    const stickyHeight = document.querySelector('[data-sticky-header]')?.offsetHeight || 120;
    const top = el.getBoundingClientRect().top + window.scrollY - stickyHeight - 8;
    window.scrollTo({ top, behavior: 'smooth' });
  }, [jumpTarget]);

  // Day-zero store (instant onboarding): live before its menu exists.
  // Must stay after every hook above.
  if (menu?.menuPending) {
    return <MenuComingSoon restaurantName={menu.restaurantName || restaurantName} />;
  }

  return (
    <div data-testid="menu-tab">
      {isCounter && comboTemplates.length > 0 && (
        <div className="border-b border-primary-100 bg-primary-50 px-4 py-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-primary-900">Meal deals</p>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {comboTemplates.map((t) => (
              <button
                key={t._id}
                type="button"
                onClick={() => setComboBuilderTemplate(t)}
                className="min-w-[148px] shrink-0 rounded-xl border-2 border-primary-200 bg-white p-3 text-left shadow-sm active:scale-[0.98]"
              >
                <span className="text-sm font-bold text-gray-900">{t.name}</span>
                <p className="mt-1 text-lg font-black text-primary-700">₹{t.price}</p>
                {t.savings > 0 && <p className="text-xs font-medium text-green-600">Save ₹{t.savings}</p>}
              </button>
            ))}
          </div>
        </div>
      )}
      {/* Sticky bar: header + Smart Bar + category tabs */}
      <div className="sticky top-0 z-10 bg-white shadow-sm" data-sticky-header>
        {isScrolled ? (
          <>
            <MenuHeaderCompact
              restaurantName={restaurantName}
              vegFilter={vegFilter}
              onVegChange={setVegFilter}
              categoryKeys={categoryKeys}
              activeCategory={activeCategory}
              onCategoryChange={handleCategoryChange}
              hasRecommendations={customerSuggestions.length > 0}
              segment={segment}
            />
            <div className="px-3 pb-2">
              <SmartBar
                restaurantId={tableInfo?.restaurantId}
                menuItems={menu?.items}
                aiEnabled={aiEnabled}
                bestsellers={bestsellers}
                cart={cart}
                menu={menu}
                vegFilter={vegFilter}
                chatMessages={menuChatMessages}
                chatLoading={menuChatLoading}
                onSendMessage={sendMessage}
                onSearchChange={setMenuSearchQuery}
                onAddToCart={addToCart}
                nudgeHighlight={smartBarNudge}
                compact
                chatInputValue={menuChatInput}
                onChatInputChange={setMenuChatInput}
                suggestedItems={suggestedItems}
                upsellItems={upsellItems}
                onExpandChange={setSmartBarExpanded}
                expanded={smartBarExpanded}
                getEffectivePrice={getEffectivePrice}
              />
            </div>
          </>
        ) : (
          <>
            <MenuHeader
              restaurantName={restaurantName}
              tableNumber={tableInfo?.tableNumber}
              welcomeBackName={welcomeBackName}
              restaurantRating={restaurantRating}
              vegFilter={vegFilter}
              onVegChange={setVegFilter}
              deliveryOnly={deliveryOnly}
            />
            <div className="px-4 pb-3">
              <SmartBar
                restaurantId={tableInfo?.restaurantId}
                menuItems={menu?.items}
                aiEnabled={aiEnabled}
                bestsellers={bestsellers}
                cart={cart}
                menu={menu}
                vegFilter={vegFilter}
                chatMessages={menuChatMessages}
                chatLoading={menuChatLoading}
                onSendMessage={sendMessage}
                onSearchChange={setMenuSearchQuery}
                onAddToCart={addToCart}
                nudgeHighlight={smartBarNudge}
                chatInputValue={menuChatInput}
                onChatInputChange={setMenuChatInput}
                suggestedItems={suggestedItems}
                upsellItems={upsellItems}
                onExpandChange={setSmartBarExpanded}
                expanded={smartBarExpanded}
                getEffectivePrice={getEffectivePrice}
              />
            </div>
          </>
        )}
      </div>
      {!isOpen && (
        <div
          role="status"
          aria-live="polite"
          className="border-b border-amber-200 bg-amber-50 px-4 py-3 text-center"
        >
          <p className="text-sm font-semibold text-amber-900">
            We&apos;re closed{opensAt ? ` — opens at ${opensAt}` : ''}
          </p>
        </div>
      )}

      <div className={smartBarExpanded ? 'pointer-events-none opacity-50 transition-opacity' : 'transition-opacity'}>
        <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

        {/* First thing under the header on purpose: a scan lands here, and the
            deals are the reason a combo is discoverable at all. Renders nothing
            unless the store is opted into flags.offersOnMenu. */}
        <OffersStrip
          offers={menuOffers}
          menuItems={allItems}
          getEffectivePrice={getEffectivePrice}
          onAddOffer={handleAddOffer}
          onApplyCode={handleApplyCode}
        />

        {menu?.queueInfo && (menu.queueInfo.estimatedWaitMinutes > 0 || menu.queueInfo.isBusy) && (
          <div className="mx-auto max-w-2xl px-4 py-2 sm:px-6">
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
              {menu.queueInfo.estimatedWaitMinutes > 0 ? (
                <span>Estimated wait ~{menu.queueInfo.estimatedWaitMinutes} min</span>
              ) : menu.queueInfo.isBusy ? (
                <span>Busy — orders may take longer than usual</span>
              ) : null}
              {menu.queueInfo.queueLength > 0 && (
                <span className="ml-2 text-amber-700">
                  ({menu.queueInfo.queueLength} order{menu.queueInfo.queueLength !== 1 ? 's' : ''} ahead)
                </span>
              )}
            </div>
          </div>
        )}

        <CategoryIconGrid
          categoryKeys={categoryKeys}
          activeCategory={activeCategory}
          onCategoryChange={handleCategoryChange}
          segment={segment}
          hasRecommendations={customerSuggestions.length > 0}
          icons={menu?.settings?.categoryIcons}
        />

        {usualLoading && (
          <div className="mx-auto max-w-2xl px-4 py-2 sm:px-6">
            <p className="text-center text-sm text-gray-500">Checking your usual…</p>
          </div>
        )}
        {!usualLoading && usualHistory?.items?.length > 0 && (
          <section className="mx-auto max-w-2xl px-4 py-3 sm:px-6" aria-label="Your usual">
            <div className="rounded-xl border border-primary-200 bg-primary-50 p-4">
              <p className="text-sm font-semibold text-gray-900">
                Welcome back{customerName ? `, ${customerName.split(' ')[0]}` : ''}!
              </p>
              <p className="mt-1 text-sm text-gray-600">
                Your usual: {usualHistory.items.map((i) => `${i.name}${i.variantLabel ? ` (${i.variantLabel})` : ''}${(i.qty || 1) > 1 ? ` × ${i.qty}` : ''}`).join(' + ')}
              </p>
              <p className="mt-1 text-sm font-semibold text-primary-700">₹{usualHistory.total ?? 0}</p>
              <button
                type="button"
                onClick={() => handleOrderUsual?.(usualHistory.items, usualHistory.total)}
                className="mt-3 w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-primary-700 active:scale-[0.98]"
              >
                Reorder
              </button>
            </div>
          </section>
        )}

        <CuratedSection
          items={curatedItems}
          getEffectivePrice={getEffectivePrice}
          onAddToCart={addToCart}
          // Same opener as the main list's cards: resolveItemForDetail merges the
          // strip's partial row with the full menu item, so the sheet gets sizes,
          // add-ons and the full description.
          onViewDetail={(it) => {
            setSelectedItemDetail(resolveItemForDetail(it));
            setDetailSheetQty(1);
          }}
          compact={compactRows}
        />

        {menu?.banners?.length > 0 && (
        <section className="mx-auto max-w-2xl px-4 pt-2 sm:px-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">Current offers</h2>
          <BannerCarousel banners={menu.banners} />
        </section>
      )}

        {mustTryItems.length > 0 && (
          <section className="mx-auto max-w-2xl px-4 py-4 sm:px-6" id="section-must-try">
            <h2 className="mb-1 text-lg font-bold text-gray-900 sm:text-xl">Must Try</h2>
            <p className="mb-4 text-sm text-gray-500">Staff picks and today&apos;s specials</p>
            <div className={itemListClass}>
              {mustTryItems.map((item) => {
                const itemId = item._id?.toString?.() ?? item._id;
                const effZone = getEffectiveZoneForItem ? getEffectiveZoneForItem(item) : tablePriceZone;
                const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (effZone === 'ac' ? 'ac' : effZone === 'non_ac' ? 'non_ac' : null);
                const qty =
                  cart.find(
                    (c) =>
                      (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                      (c.variantKey ?? null) === (variantKeyForItem ?? null)
                  )?.quantity || 0;
                const b = bestsellerMap.get(itemId);
                return (
                  <MenuItemCard
                    key={item._id}
                    compact={compactRows}
                    item={item}
                    effectivePrice={getEffectivePrice(item)}
                    cartQty={qty}
                    instructions={instructions[item._id] || ''}
                    showVariantSelector={getShowVariantSelectorForItem ? getShowVariantSelectorForItem(item) : showVariantSelector}
                    selectedVariant={selectedVariantByItem[itemId]}
                    dishSummary={dishSummaryMap[itemId]}
                    isSuggested={suggestionIds.has(itemId)}
                    isBestseller={!!b}
                    orderCount={b?.orderCount}
                    tablePriceZone={getEffectiveZoneForItem ? (getEffectiveZoneForItem(item) ?? tablePriceZone) : tablePriceZone}
                    priceForVariant={getVariantPrice ? (v) => getVariantPrice(item, v) : undefined}
                    onAddToCart={addToCart}
                    onSetInstruction={(id, value) => setCartInstruction(id, value)}
                    onVariantSelect={handleVariantSelectLocal}
                    onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                    onViewDetail={(it) => {
                      setSelectedItemDetail(resolveItemForDetail(it));
                      setDetailSheetQty(1);
                    }}
                  />
                );
              })}
            </div>
          </section>
        )}

        {isGroupOrder && (
        <GroupOrderBanner
          isGroupStarter={isGroupStarter}
          joinCode={joinCode}
          onCopyLink={copyJoinLink}
          onLeaveGroup={handleLeaveGroup}
          canLeave={!isGroupStarter || groupMemberCount <= 1}
        />
      )}

      <main className="mx-auto max-w-2xl px-4 pb-28 pt-2 sm:px-6 overscroll-contain page-enter">
        {error && !(tableInfo && error === 'Failed to load') && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {menuSearchQuery?.trim() && categoryKeys.length === 0 && (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-gray-100 bg-white p-8 text-center shadow-sm">
            <span className="mb-4 text-5xl" aria-hidden>🔍</span>
            <h2 className="text-lg font-semibold text-gray-900">Nothing found for &quot;{menuSearchQuery.trim()}&quot;</h2>
            <p className="mt-1 text-sm text-gray-500">Try a different search or ask AI for suggestions.</p>
            <button
              type="button"
              onClick={() => setSmartBarExpanded(true)}
              className="mt-6 rounded-xl bg-primary-600 px-6 py-3 text-sm font-semibold text-white"
            >
              Ask AI
            </button>
          </div>
        )}

        {mealGap && (
          <button
            type="button"
            onClick={() => scrollToCategory(mealGap.category)}
            className="mx-4 mb-3 flex w-full items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-left shadow-sm transition-colors active:bg-blue-100"
          >
            <span className="flex-1 text-sm font-medium text-blue-800 min-w-0">
              {mealGap.message}
            </span>
            <span className="shrink-0 text-sm font-medium text-blue-600">See options →</span>
          </button>
        )}

        {activeCategory === RECOMMENDED_CATEGORY && (
          <section className="mb-10 sm:mb-12">
            <h2 className="mb-6 text-xl font-bold text-gray-900 sm:mb-8 sm:text-2xl">Recommended for you</h2>
            <div className={itemListClass}>
              {recommendedFilteredBySearch.length === 0 ? (
                <div className="flex flex-col items-center py-8 text-center">
                  <span className="text-4xl" aria-hidden>📋</span>
                  <p className="mt-2 text-sm text-gray-500">No matching recommendations.</p>
                </div>
              ) : (
                recommendedFilteredBySearch.map((item) => {
                  const itemId = item._id?.toString?.() ?? item._id;
                  const effZoneRec = getEffectiveZoneForItem ? getEffectiveZoneForItem(item) : tablePriceZone;
                  const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (effZoneRec === 'ac' ? 'ac' : effZoneRec === 'non_ac' ? 'non_ac' : null);
                  const qty =
                    cart.find(
                      (c) =>
                        (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                        (c.variantKey ?? null) === (variantKeyForItem ?? null)
                    )?.quantity || 0;
                  const b = bestsellerMap.get(itemId);
                  return (
                    <MenuItemCard
                      key={item._id}
                      compact={compactRows}
                      item={item}
                      effectivePrice={item.price}
                      cartQty={qty}
                      instructions={instructions[item._id] || ''}
                      showVariantSelector={false}
                      selectedVariant={null}
                      dishSummary={dishSummaryMap[itemId]}
                      isSuggested={suggestionIds.has(itemId)}
                      isBestseller={!!b}
                      orderCount={b?.orderCount}
                      tablePriceZone={tablePriceZone}
                      priceForVariant={getVariantPrice ? (v) => getVariantPrice(item, v) : undefined}
                      onAddToCart={addToCart}
                      onSetInstruction={(id, value) => setCartInstruction(id, value)}
                      onVariantSelect={handleVariantSelectLocal}
                      onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                      onViewDetail={(it) => {
                        setSelectedItemDetail(resolveItemForDetail(it));
                        setDetailSheetQty(1);
                      }}
                    />
                  );
                })
              )}
            </div>
          </section>
        )}

        {activeCategory === ALL_CATEGORY &&
          categoryKeys.map((cat) => {
            const items = itemsByCategorySorted[cat] || [];
            const VISIBLE_LIMIT = 7;
            const isExpCat = expandedCategories[cat];
            const visibleItems = isExpCat ? items : items.slice(0, VISIBLE_LIMIT);
            const hasMore = items.length > VISIBLE_LIMIT && !isExpCat;
            return (
              <section
                key={cat}
                id={`section-${cat.replace(/\s+/g, '-')}`}
                data-section-category={cat}
                className="mb-10 sm:mb-12"
              >
                <h2 className="mb-6 border-l-4 border-primary-500 pl-3 text-xl font-bold text-gray-900 sm:mb-8 sm:text-2xl">{cat}<span className="ml-2 text-sm font-normal text-gray-500">({items.length})</span></h2>
                <div className={itemListClass}>
                  {visibleItems.map((item) => {
                    const itemId = item._id?.toString?.() ?? item._id;
                    const effZoneCat = getEffectiveZoneForItem ? getEffectiveZoneForItem(item) : tablePriceZone;
                    const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (effZoneCat === 'ac' ? 'ac' : effZoneCat === 'non_ac' ? 'non_ac' : null);
                    const qty =
                      cart.find(
                        (c) =>
                          (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                          (c.variantKey ?? null) === (variantKeyForItem ?? null)
                      )?.quantity || 0;
                    const b = bestsellerMap.get(itemId);
                    return (
                      <MenuItemCard
                        key={item._id}
                        compact={compactRows}
                        item={item}
                        effectivePrice={getEffectivePrice(item)}
                        basePrice={getBasePrice ? getBasePrice(item) : undefined}
                        cartQty={qty}
                        instructions={instructions[item._id] || ''}
                        showVariantSelector={getShowVariantSelectorForItem ? getShowVariantSelectorForItem(item) : showVariantSelector}
                        selectedVariant={selectedVariantByItem[itemId]}
                        dishSummary={dishSummaryMap[itemId]}
                        isSuggested={suggestionIds.has(itemId)}
                        isBestseller={!!b}
                        orderCount={b?.orderCount}
                        tablePriceZone={getEffectiveZoneForItem ? (getEffectiveZoneForItem(item) ?? tablePriceZone) : tablePriceZone}
                        priceForVariant={getVariantPrice ? (v) => getVariantPrice(item, v) : undefined}
                        onAddToCart={addToCart}
                        onSetInstruction={(id, value) => setCartInstruction(id, value)}
                        onVariantSelect={handleVariantSelectLocal}
                        onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                        onViewDetail={(it) => {
                          setSelectedItemDetail(resolveItemForDetail(it));
                          setDetailSheetQty(1);
                        }}
                      />
                    );
                  })}
                </div>
                {hasMore && (
                  <button
                    type="button"
                    onClick={() => setExpandedCategories((prev) => ({ ...prev, [cat]: true }))}
                    className="mt-3 w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 text-sm font-medium text-primary-600 hover:bg-gray-100 active:scale-[0.98] transition-all"
                  >
                    Show all {items.length} items in {cat}
                  </button>
                )}
              </section>
            );
          })}

        {activeCategory &&
          activeCategory !== RECOMMENDED_CATEGORY &&
          activeCategory !== ALL_CATEGORY &&
          itemsByCategorySorted[activeCategory] && (() => {
            const cat = activeCategory;
            const items = itemsByCategorySorted[cat] || [];
            const VISIBLE_LIMIT = 7;
            const isExpCat = expandedCategories[cat];
            const visibleItems = isExpCat ? items : items.slice(0, VISIBLE_LIMIT);
            const hasMore = items.length > VISIBLE_LIMIT && !isExpCat;
            return (
              <section id={`section-${cat.replace(/\s+/g, '-')}`} className="mb-10 sm:mb-12">
                <h2 className="mb-6 border-l-4 border-primary-500 pl-3 text-xl font-bold text-gray-900 sm:mb-8 sm:text-2xl">{cat}<span className="ml-2 text-sm font-normal text-gray-500">({items.length})</span></h2>
                <div className={itemListClass}>
                  {visibleItems.map((item) => {
                    const itemId = item._id?.toString?.() ?? item._id;
                    const effZoneCat = getEffectiveZoneForItem ? getEffectiveZoneForItem(item) : tablePriceZone;
                    const variantKeyForItem = selectedVariantByItem[itemId]?.key ?? (effZoneCat === 'ac' ? 'ac' : effZoneCat === 'non_ac' ? 'non_ac' : null);
                    const qty =
                      cart.find(
                        (c) =>
                          (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                          (c.variantKey ?? null) === (variantKeyForItem ?? null)
                      )?.quantity || 0;
                    const b = bestsellerMap.get(itemId);
                    return (
                      <MenuItemCard
                        key={item._id}
                        compact={compactRows}
                        item={item}
                        effectivePrice={getEffectivePrice(item)}
                        basePrice={getBasePrice ? getBasePrice(item) : undefined}
                        cartQty={qty}
                        instructions={instructions[item._id] || ''}
                        showVariantSelector={getShowVariantSelectorForItem ? getShowVariantSelectorForItem(item) : showVariantSelector}
                        selectedVariant={selectedVariantByItem[itemId]}
                        dishSummary={dishSummaryMap[itemId]}
                        isSuggested={suggestionIds.has(itemId)}
                        isBestseller={!!b}
                        orderCount={b?.orderCount}
                        tablePriceZone={getEffectiveZoneForItem ? (getEffectiveZoneForItem(item) ?? tablePriceZone) : tablePriceZone}
                        priceForVariant={getVariantPrice ? (v) => getVariantPrice(item, v) : undefined}
                        onAddToCart={addToCart}
                        onSetInstruction={(id, value) => setCartInstruction(id, value)}
                        onVariantSelect={handleVariantSelectLocal}
                        onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                        onViewDetail={(it) => {
                          setSelectedItemDetail(resolveItemForDetail(it));
                          setDetailSheetQty(1);
                        }}
                      />
                    );
                  })}
                </div>
                {hasMore && (
                  <button
                    type="button"
                    onClick={() => setExpandedCategories((prev) => ({ ...prev, [cat]: true }))}
                    className="mt-3 w-full rounded-lg border border-gray-200 bg-gray-50 py-2.5 text-sm font-medium text-primary-600 hover:bg-gray-100 active:scale-[0.98] transition-all"
                  >
                    Show all {items.length} items in {cat}
                  </button>
                )}
              </section>
            );
          })()}
      </main>
      </div>
    </div>
  );
}
