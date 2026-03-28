import { useState, useEffect, useMemo, useRef } from 'react';
import { api } from '@/api.js';
import UsualCard from './UsualCard.jsx';

const DEFAULT_CRAVINGS = [
  { id: 'quick', label: 'Quick Bite', emoji: '🍿', courseOrders: [1], gradient: 'from-amber-50 to-orange-50', border: 'border-amber-200' },
  { id: 'meal', label: 'Full Meal', emoji: '🍛', courseOrders: [2, 3, 4], gradient: 'from-rose-50 to-pink-50', border: 'border-rose-200' },
  { id: 'drinks', label: 'Just Drinks', emoji: '🥤', courseOrders: [5], gradient: 'from-sky-50 to-blue-50', border: 'border-sky-200' },
];

const COMBO_CARD = {
  id: 'combos',
  label: 'Combo Deals',
  emoji: '🎁',
  gradient: 'from-emerald-50 to-green-50',
  border: 'border-emerald-200',
};

export default function CravingGrid({
  restaurantId,
  menuItems = [],
  comboTemplates = [],
  usualHistory,
  usualLoading,
  customerName,
  onSelectCraving,
  onSelectCombos,
  onReorderUsual,
  onFullMenu,
}) {
  const [treeNodes, setTreeNodes] = useState(null);
  const [flowFetched, setFlowFetched] = useState(false);
  const [usualDismissed, setUsualDismissed] = useState(false);
  const fullMenuSignaledRef = useRef(false);

  useEffect(() => {
    if (!restaurantId) return;
    setFlowFetched(false);
    api
      .get(`/public/restaurants/${restaurantId}/ordering-flow`)
      .then((res) => {
        const d = res.data;
        if (d?.enabled && Array.isArray(d.nodes) && d.nodes.length > 0) {
          setTreeNodes(d);
        } else {
          setTreeNodes(null);
        }
      })
      .catch(() => setTreeNodes(null))
      .finally(() => setFlowFetched(true));
  }, [restaurantId]);

  const cravings = useMemo(() => {
    if (treeNodes) {
      const rootIds = treeNodes.rootChildren || [];
      const nodeMap = new Map(treeNodes.nodes.map((n) => [n.id, n]));
      return rootIds.slice(0, 6).map((id) => {
        const node = nodeMap.get(id);
        return {
          id,
          label: node?.label || id,
          emoji: node?.emoji || '🍽️',
          gradient: 'from-gray-50 to-slate-50',
          border: 'border-gray-200',
          treeNodeId: id,
          itemCount: countTreeItems(node, nodeMap),
        };
      });
    }

    const cards = DEFAULT_CRAVINGS.map((c) => {
      const count = menuItems.filter(
        (i) => i.isAvailable !== false && c.courseOrders.includes(i.courseOrder)
      ).length;
      return count > 0 ? { ...c, itemCount: count } : null;
    }).filter(Boolean);

    if (comboTemplates.length > 0) {
      cards.push({ ...COMBO_CARD, itemCount: comboTemplates.length });
    }

    return cards.slice(0, 6);
  }, [treeNodes, menuItems, comboTemplates]);

  useEffect(() => {
    if (!flowFetched || usualLoading || fullMenuSignaledRef.current) return;
    const availableCount = menuItems.filter((i) => i.isAvailable !== false).length;
    const hasTree = treeNodes != null;
    if (availableCount > 0 && availableCount < 10 && !hasTree) {
      fullMenuSignaledRef.current = true;
      onFullMenu?.();
    }
  }, [flowFetched, usualLoading, menuItems, treeNodes, onFullMenu]);

  const showUsual = !usualDismissed && !usualLoading && (usualHistory?.items?.length ?? 0) > 0;

  if (flowFetched && menuItems.filter((i) => i.isAvailable !== false).length < 10 && !treeNodes) {
    return null;
  }

  return (
    <div className="space-y-4 px-4 py-4">
      {showUsual && (
        <UsualCard
          customerName={customerName}
          items={usualHistory.items}
          total={usualHistory.total}
          onReorder={() => onReorderUsual?.(usualHistory.items, usualHistory.total)}
          onDismiss={() => setUsualDismissed(true)}
        />
      )}

      <div className="grid grid-cols-2 gap-3">
        {cravings.map((card) => (
          <button
            key={card.id}
            type="button"
            onClick={() => {
              if (card.id === 'combos') {
                onSelectCombos?.();
              } else {
                onSelectCraving?.(card);
              }
            }}
            className={`flex h-[120px] flex-col items-center justify-center gap-2 rounded-2xl border bg-gradient-to-br shadow-sm transition active:scale-[0.97] ${card.gradient} ${card.border}`}
          >
            <span className="text-3xl">{card.emoji}</span>
            <span className="text-sm font-bold text-gray-900">{card.label}</span>
            {card.itemCount > 0 && (
              <span className="text-xs text-gray-400">{card.itemCount} items</span>
            )}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onFullMenu}
        className="mx-auto flex items-center gap-1.5 rounded-full px-5 py-2 text-sm font-semibold text-gray-500 transition hover:text-gray-700"
      >
        <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
        </svg>
        Full Menu
      </button>
    </div>
  );
}

function countTreeItems(node, nodeMap) {
  if (!node) return 0;
  let count = node.items?.length || 0;
  (node.children || []).forEach((childId) => {
    count += countTreeItems(nodeMap.get(childId), nodeMap);
  });
  return count;
}
