import { useEffect, useMemo, useRef, useState } from 'react';
import { RECOMMENDED_CATEGORY, ALL_CATEGORY } from '../../constants/menu.js';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import MenuHeader from '../../components/menu/MenuHeader.jsx';
import MenuHeaderCompact from '../../components/menu/MenuHeaderCompact.jsx';
import BannerCarousel from '../../components/menu/BannerCarousel.jsx';
import GroupOrderBanner from '../../components/menu/GroupOrderBanner.jsx';
import RecommendedStrip from '../../components/menu/RecommendedStrip.jsx';
import MenuCategoryTabs from '../../components/menu/MenuCategoryTabs.jsx';
import MenuItemCard from '../../components/menu/MenuItemCard.jsx';

export default function MenuTab() {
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
    selectedVariantByItem,
    setReviewModalDish,
    setSelectedItemDetail,
    setDetailSheetQty,
    addToCart,
    setCartInstruction,
    handleVariantSelect,
    getEffectivePrice,
    isGroupOrder,
    isGroupStarter,
    joinCode,
    copyJoinLink,
    handleLeaveGroup,
    groupMemberCount,
  } = ctx;

  const allItems = menu?.items || [];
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
  const categoryKeys = Object.keys(itemsByCategory);
  const todaysSpecials = useMemo(
    () => itemsFilteredByVeg.filter((item) => item.isTodaysSpecial),
    [itemsFilteredByVeg]
  );
  const chefSpecials = useMemo(
    () => itemsFilteredByVeg.filter((item) => item.isChefSpecial),
    [itemsFilteredByVeg]
  );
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

  const sentinelRef = useRef(null);
  const [isScrolled, setIsScrolled] = useState(false);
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

  return (
    <>
      {/* Sticky bar: full header when at top, compact (search + veg + categories) when scrolled */}
      <div className="sticky top-0 z-10 bg-white shadow-sm">
        {isScrolled ? (
          <MenuHeaderCompact
            restaurantName={restaurantName}
            menuSearchQuery={menuSearchQuery}
            onSearchChange={setMenuSearchQuery}
            vegFilter={vegFilter}
            onVegChange={setVegFilter}
            categoryKeys={categoryKeys}
            activeCategory={activeCategory}
            onCategoryChange={setActiveCategory}
            hasRecommendations={customerSuggestions.length > 0}
          />
        ) : (
          <>
            <MenuHeader
              restaurantName={restaurantName}
              tableNumber={tableInfo?.tableNumber}
              welcomeBackName={welcomeBackName}
              restaurantRating={restaurantRating}
              menuSearchQuery={menuSearchQuery}
              onSearchChange={setMenuSearchQuery}
              vegFilter={vegFilter}
              onVegChange={setVegFilter}
              deliveryOnly={deliveryOnly}
            />
            {(categoryKeys.length > 0 || customerSuggestions.length > 0) && (
              <MenuCategoryTabs
                categoryKeys={categoryKeys}
                activeCategory={activeCategory}
                onCategoryChange={setActiveCategory}
                hasRecommendations={customerSuggestions.length > 0}
                vegFilter={vegFilter}
                onVegChange={setVegFilter}
              />
            )}
          </>
        )}
      </div>
      <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />

      {menu?.banners?.length > 0 && (
        <section className="mx-auto max-w-2xl px-4 pt-2 sm:px-6">
          <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">Current offers</h2>
          <BannerCarousel banners={menu.banners} />
        </section>
      )}

      {todaysSpecials.length > 0 && (
        <section className="mx-auto max-w-2xl px-4 py-4 sm:px-6">
          <h2 className="mb-4 text-lg font-bold text-gray-900 sm:text-xl">Today&apos;s special</h2>
          <div className="space-y-5">
            {todaysSpecials.map((item) => {
              const itemId = item._id?.toString?.() ?? item._id;
              const qty =
                cart.find(
                  (c) =>
                    (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                    c.price === getEffectivePrice(item)
                )?.quantity || 0;
              return (
                <MenuItemCard
                  key={item._id}
                  item={item}
                  effectivePrice={getEffectivePrice(item)}
                  cartQty={qty}
                  instructions={instructions[item._id] || ''}
                  showVariantSelector={showVariantSelector}
                  selectedVariant={selectedVariantByItem[itemId]}
                  dishSummary={dishSummaryMap[itemId]}
                  isSuggested={suggestionIds.has(itemId)}
                  tablePriceZone={tablePriceZone}
                  onAddToCart={addToCart}
                  onSetInstruction={(id, value) => setCartInstruction(id, value)}
                  onVariantSelect={handleVariantSelectLocal}
                  onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                  onViewDetail={(item) => {
                    setSelectedItemDetail(item);
                    setDetailSheetQty(1);
                  }}
                />
              );
            })}
          </div>
        </section>
      )}

      {chefSpecials.length > 0 && (
        <section className="mx-auto max-w-2xl px-4 py-4 sm:px-6">
          <h2 className="mb-4 text-lg font-bold text-gray-900 sm:text-xl">Chef&apos;s special</h2>
          <div className="space-y-5">
            {chefSpecials.map((item) => {
              const itemId = item._id?.toString?.() ?? item._id;
              const qty =
                cart.find(
                  (c) =>
                    (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                    c.price === getEffectivePrice(item)
                )?.quantity || 0;
              return (
                <MenuItemCard
                  key={item._id}
                  item={item}
                  effectivePrice={getEffectivePrice(item)}
                  cartQty={qty}
                  instructions={instructions[item._id] || ''}
                  showVariantSelector={showVariantSelector}
                  selectedVariant={selectedVariantByItem[itemId]}
                  dishSummary={dishSummaryMap[itemId]}
                  isSuggested={suggestionIds.has(itemId)}
                  tablePriceZone={tablePriceZone}
                  onAddToCart={addToCart}
                  onSetInstruction={(id, value) => setCartInstruction(id, value)}
                  onVariantSelect={handleVariantSelectLocal}
                  onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                  onViewDetail={(item) => {
                    setSelectedItemDetail(item);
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

      <RecommendedStrip
        title="Recommended for you"
        subtitle="Based on your orders"
        items={customerSuggestions}
        onAddToCart={addToCart}
      />

      <main className="mx-auto max-w-2xl px-4 pb-28 pt-2 sm:px-6">
        {error && !(tableInfo && error === 'Failed to load') && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {activeCategory === RECOMMENDED_CATEGORY && (
          <section className="mb-10 sm:mb-12">
            <h2 className="mb-6 text-xl font-bold text-gray-900 sm:mb-8 sm:text-2xl">Recommended for you</h2>
            <div className="space-y-5">
              {recommendedFilteredBySearch.length === 0 ? (
                <p className="text-sm text-gray-500">No matching recommendations.</p>
              ) : (
                recommendedFilteredBySearch.map((item) => {
                  const itemId = item._id?.toString?.() ?? item._id;
                  const qty =
                    cart.find(
                      (c) =>
                        (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                        c.price === item.price
                    )?.quantity || 0;
                  return (
                    <MenuItemCard
                      key={item._id}
                      item={item}
                      effectivePrice={item.price}
                      cartQty={qty}
                      instructions={instructions[item._id] || ''}
                      showVariantSelector={false}
                      selectedVariant={null}
                      dishSummary={dishSummaryMap[itemId]}
                      isSuggested={suggestionIds.has(itemId)}
                      tablePriceZone={tablePriceZone}
                      onAddToCart={addToCart}
                      onSetInstruction={(id, value) => setCartInstruction(id, value)}
                      onVariantSelect={handleVariantSelectLocal}
                      onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                      onViewDetail={(item) => {
                        setSelectedItemDetail(item);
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
          categoryKeys.map((cat) => (
            <section key={cat} className="mb-10 sm:mb-12">
              <h2 className="mb-6 text-xl font-bold text-gray-900 sm:mb-8 sm:text-2xl">{cat}</h2>
              <div className="space-y-5">
                {itemsByCategory[cat].map((item) => {
                  const itemId = item._id?.toString?.() ?? item._id;
                  const qty =
                    cart.find(
                      (c) =>
                        (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                        c.price === getEffectivePrice(item)
                    )?.quantity || 0;
                  return (
                    <MenuItemCard
                      key={item._id}
                      item={item}
                      effectivePrice={getEffectivePrice(item)}
                      cartQty={qty}
                      instructions={instructions[item._id] || ''}
                      showVariantSelector={showVariantSelector}
                      selectedVariant={selectedVariantByItem[itemId]}
                      dishSummary={dishSummaryMap[itemId]}
                      isSuggested={suggestionIds.has(itemId)}
                      tablePriceZone={tablePriceZone}
                      onAddToCart={addToCart}
                      onSetInstruction={(id, value) => setCartInstruction(id, value)}
                      onVariantSelect={handleVariantSelectLocal}
                      onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                      onViewDetail={(item) => {
                        setSelectedItemDetail(item);
                        setDetailSheetQty(1);
                      }}
                    />
                  );
                })}
              </div>
            </section>
          ))}

        {activeCategory &&
          activeCategory !== RECOMMENDED_CATEGORY &&
          activeCategory !== ALL_CATEGORY &&
          itemsByCategory[activeCategory] && (
            <section className="mb-10 sm:mb-12">
              <h2 className="mb-6 text-xl font-bold text-gray-900 sm:mb-8 sm:text-2xl">{activeCategory}</h2>
              <div className="space-y-5">
                {itemsByCategory[activeCategory].map((item) => {
                  const itemId = item._id?.toString?.() ?? item._id;
                  const qty =
                    cart.find(
                      (c) =>
                        (c.menuItemId?.toString?.() ?? c.menuItemId) === itemId &&
                        c.price === getEffectivePrice(item)
                    )?.quantity || 0;
                  return (
                    <MenuItemCard
                      key={item._id}
                      item={item}
                      effectivePrice={getEffectivePrice(item)}
                      cartQty={qty}
                      instructions={instructions[item._id] || ''}
                      showVariantSelector={showVariantSelector}
                      selectedVariant={selectedVariantByItem[itemId]}
                      dishSummary={dishSummaryMap[itemId]}
                      isSuggested={suggestionIds.has(itemId)}
                      tablePriceZone={tablePriceZone}
                      onAddToCart={addToCart}
                      onSetInstruction={(id, value) => setCartInstruction(id, value)}
                      onVariantSelect={handleVariantSelectLocal}
                      onSeeReviews={(_, summary) => setReviewModalDish({ item, summary })}
                      onViewDetail={(item) => {
                        setSelectedItemDetail(item);
                        setDetailSheetQty(1);
                      }}
                    />
                  );
                })}
              </div>
            </section>
          )}
      </main>
    </>
  );
}
