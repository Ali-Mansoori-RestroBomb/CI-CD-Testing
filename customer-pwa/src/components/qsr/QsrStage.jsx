import { useState, useCallback, useMemo } from 'react';
import { useCustomerSession } from '../../context/CustomerSessionContext.jsx';
import { api } from '@/api.js';
import QsrTopBar from './QsrTopBar.jsx';
import CravingGrid from './CravingGrid.jsx';
import CravingItemList from './CravingItemList.jsx';
import QsrFullMenu from './QsrFullMenu.jsx';
import CartPill from './CartPill.jsx';
import CartSheet from './CartSheet.jsx';
import OrderStatusPanel from './OrderStatusPanel.jsx';
import WaterNudgePill from './WaterNudgePill.jsx';
import SmartBar from '../menu/SmartBar.jsx';

const TERMINAL = new Set(['served', 'delivered', 'cancelled']);

export default function QsrStage() {
  const ctx = useCustomerSession();
  const {
    tableInfo,
    menu,
    restaurantName,
    cart,
    subtotal,
    total,
    addToCart,
    setSelectedItemDetail,
    setDetailSheetQty,
    getEffectivePrice,
    bestsellers,
    usualHistory,
    usualLoading,
    customerName,
    handleOrderUsual,
    comboTemplates,
    setComboBuilderTemplate,
    sessionOrders,
    orderResult,
    menuChatMessages,
    menuChatLoading,
    sendMessage: sendMessageForSmartBar,
    setMenuSearchQuery,
    smartBarExpanded,
    setSmartBarExpanded,
    menuChatInput,
    setMenuChatInput,
    suggestedItems,
    upsellItems,
    smartBarNudge,
    waiterNudge,
    waiterDismiss,
    handlePlaceWaterOrder,
  } = ctx;

  const aiEnabled = ctx.aiEnabled;

  const [stage, setStage] = useState('landing');
  const [activeCraving, setActiveCraving] = useState(null);
  const [cartSheetOpen, setCartSheetOpen] = useState(false);
  const [statusPanelOpen, setStatusPanelOpen] = useState(false);
  const [searchExpanded, setSearchExpanded] = useState(false);

  const menuItems = menu?.items || [];

  const handleSelectCraving = useCallback(
    async (craving) => {
      setActiveCraving(craving);

      if (craving.treeNodeId && tableInfo?.restaurantId) {
        try {
          const res = await api.get(`/public/restaurants/${tableInfo.restaurantId}/ordering-flow`);
          const d = res.data;
          if (d?.nodes) {
            const nodeMap = new Map(d.nodes.map((n) => [n.id, n]));
            const ids = collectTreeItemIds(nodeMap.get(craving.treeNodeId), nodeMap);
            setActiveCraving((prev) => (prev ? { ...prev, treeItemIds: ids } : null));
          }
        } catch {
          setActiveCraving((prev) => prev);
        }
      }

      setStage('craving-items');
    },
    [tableInfo?.restaurantId]
  );

  const handleSelectCombos = useCallback(() => {
    if (comboTemplates.length > 0) {
      setComboBuilderTemplate(comboTemplates[0]);
    }
  }, [comboTemplates, setComboBuilderTemplate]);

  const handleFullMenu = useCallback(() => {
    setStage('full-menu');
  }, []);

  const handleBack = useCallback(() => {
    setStage('landing');
    setActiveCraving(null);
  }, []);

  const handleViewDetail = useCallback(
    (item) => {
      setSelectedItemDetail(item);
      setDetailSheetQty(1);
    },
    [setSelectedItemDetail, setDetailSheetQty]
  );

  const handleReorderUsual = useCallback(
    (items, orderTotal) => {
      handleOrderUsual?.(items, orderTotal, { skipNavigate: true });
      setCartSheetOpen(true);
    },
    [handleOrderUsual]
  );

  const activeOrderCount = useMemo(() => {
    const sid = orderResult?._id?.toString?.() ?? orderResult?.id?.toString?.();
    let n = (sessionOrders || []).filter((o) => o.status && !TERMINAL.has(o.status)).length;
    if (orderResult?.status && !TERMINAL.has(orderResult.status)) {
      const inSession = (sessionOrders || []).some(
        (o) => (o._id ?? o.id)?.toString?.() === sid
      );
      if (!inSession) n += 1;
    }
    return n;
  }, [sessionOrders, orderResult]);

  const backLabel =
    stage === 'craving-items'
      ? activeCraving?.label || 'Back'
      : stage === 'full-menu'
        ? 'Menu'
        : null;

  return (
    <div className="min-h-screen bg-gray-50">
      <QsrTopBar
        restaurantName={restaurantName}
        backLabel={backLabel}
        onBack={stage !== 'landing' ? handleBack : null}
        orderCount={activeOrderCount}
        onBellClick={() => setStatusPanelOpen(true)}
      />

      {!searchExpanded ? (
        <div className="px-4 pb-2">
          <button
            type="button"
            onClick={() => setSearchExpanded(true)}
            className="flex w-full items-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-sm text-gray-400"
          >
            <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"
              />
            </svg>
            Search or ask AI...
          </button>
        </div>
      ) : (
        <div className="px-4 pb-2">
          <SmartBar
            restaurantId={tableInfo?.restaurantId}
            menuItems={menuItems}
            aiEnabled={aiEnabled}
            bestsellers={bestsellers}
            chatMessages={menuChatMessages}
            chatLoading={menuChatLoading}
            onSendMessage={sendMessageForSmartBar}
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
          <button
            type="button"
            onClick={() => {
              setSearchExpanded(false);
              setMenuSearchQuery('');
            }}
            className="mt-1 text-xs text-gray-400 hover:text-gray-600"
          >
            Close search
          </button>
        </div>
      )}

      {stage === 'landing' && (
        <div className="animate-crossfade-in">
          <CravingGrid
            restaurantId={tableInfo?.restaurantId}
            menuItems={menuItems}
            comboTemplates={comboTemplates}
            usualHistory={usualHistory}
            usualLoading={usualLoading}
            customerName={customerName}
            onSelectCraving={handleSelectCraving}
            onSelectCombos={handleSelectCombos}
            onReorderUsual={handleReorderUsual}
            onFullMenu={handleFullMenu}
          />
          {waiterNudge?.primaryAction?.type === 'water_order' && (
            <div className="px-4">
              <WaterNudgePill
                onCold={() => handlePlaceWaterOrder?.(true, waiterDismiss)}
                onRoomTemp={() => handlePlaceWaterOrder?.(false, waiterDismiss)}
                onDismiss={waiterDismiss}
              />
            </div>
          )}
        </div>
      )}

      {stage === 'craving-items' && (
        <CravingItemList
          craving={activeCraving}
          menuItems={menuItems}
          cart={cart}
          bestsellers={bestsellers}
          onAddToCart={addToCart}
          onViewDetail={handleViewDetail}
          getEffectivePrice={getEffectivePrice}
        />
      )}

      {stage === 'full-menu' && <QsrFullMenu />}

      <CartPill
        itemCount={cart.length}
        total={subtotal ?? total ?? 0}
        onTap={() => setCartSheetOpen(true)}
      />

      <CartSheet open={cartSheetOpen} onClose={() => setCartSheetOpen(false)} />

      <OrderStatusPanel open={statusPanelOpen} onClose={() => setStatusPanelOpen(false)} />
    </div>
  );
}

function collectTreeItemIds(node, nodeMap) {
  if (!node) return [];
  const ids = [...(node.items || []).map((i) => i._id || i.menuItemId || i)];
  (node.children || []).forEach((childId) => {
    ids.push(...collectTreeItemIds(nodeMap.get(childId), nodeMap));
  });
  return ids;
}
