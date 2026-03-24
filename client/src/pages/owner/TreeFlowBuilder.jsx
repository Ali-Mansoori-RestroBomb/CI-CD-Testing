import { useState, useEffect, useMemo } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';

const genId = () => `node_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

const CATEGORY_EMOJIS = [
  '🍦', '🧋', '🍔', '🍟', '🍕', '🌮', '🥗', '🍰', '🧁', '🍩',
  '☕', '🥤', '🍗', '🌯', '🥙', '🍜', '🍱', '🥘', '🍿', '🧀',
];

function getEmoji(index) {
  return CATEGORY_EMOJIS[index % CATEGORY_EMOJIS.length];
}

export default function TreeFlowBuilder({ getUrl, putUrl, enableLabel = 'Enable guided flow' }) {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [enabled, setEnabled] = useState(false);
  const [rootChildren, setRootChildren] = useState([]);
  const [nodes, setNodes] = useState([]);
  const [menuItems, setMenuItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [expandedNodes, setExpandedNodes] = useState(new Set());
  const [itemSearch, setItemSearch] = useState('');

  useEffect(() => {
    if (!restaurantId) return;
    setLoading(true);
    Promise.all([
      axios.get(getUrl),
      axios.get(`/restaurants/${restaurantId}/menu/items`).catch(() => ({ data: [] })),
    ])
      .then(([flowRes, itemsRes]) => {
        const flow = flowRes.data;
        setEnabled(flow.enabled === true);
        setRootChildren(flow.rootChildren || []);
        setNodes(flow.nodes || []);
        setMenuItems(Array.isArray(itemsRes.data) ? itemsRes.data : itemsRes.data?.items || []);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [restaurantId, getUrl]);

  const nodeMap = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // Group menu items by category for easier selection
  const menuByCategory = useMemo(() => {
    const cats = {};
    menuItems
      .filter((i) => i.isAvailable !== false)
      .forEach((item) => {
        const cat = item.category || 'Uncategorized';
        if (!cats[cat]) cats[cat] = [];
        cats[cat].push(item);
      });
    return cats;
  }, [menuItems]);

  const updateNode = (nodeId, updates) => {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, ...updates } : n)));
  };

  const addChildNode = (parentId) => {
    const newId = genId();
    const newNode = { id: newId, label: '' };
    setNodes((prev) => {
      const updated = prev.map((n) =>
        n.id === parentId
          ? { ...n, children: [...(n.children || []), newId], menuItemIds: undefined }
          : n
      );
      return [...updated, newNode];
    });
    setExpandedNodes((prev) => new Set([...prev, newId]));
  };

  const addRootNode = () => {
    const newId = genId();
    setNodes((prev) => [...prev, { id: newId, label: '' }]);
    setRootChildren((prev) => [...prev, newId]);
    setExpandedNodes((prev) => new Set([...prev, newId]));
  };

  const removeNode = (nodeId) => {
    const idsToRemove = new Set();
    const collectIds = (id) => {
      idsToRemove.add(id);
      const n = nodeMap.get(id);
      if (n?.children) n.children.forEach(collectIds);
    };
    collectIds(nodeId);

    setNodes((prev) =>
      prev
        .filter((n) => !idsToRemove.has(n.id))
        .map((n) =>
          n.children
            ? { ...n, children: n.children.filter((c) => !idsToRemove.has(c)) }
            : n
        )
    );
    setRootChildren((prev) => prev.filter((id) => !idsToRemove.has(id)));
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      for (const id of idsToRemove) next.delete(id);
      return next;
    });
  };

  const setNodeAsCategory = (nodeId) => {
    // Switch to branch (has sub-categories)
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        return { ...n, children: n.children || [], menuItemIds: undefined };
      })
    );
  };

  const setNodeAsItems = (nodeId) => {
    // Switch to leaf (has items)
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        return { ...n, children: undefined, menuItemIds: n.menuItemIds || [] };
      })
    );
  };

  const toggleMenuItem = (nodeId, itemId) => {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        const current = n.menuItemIds || [];
        const idStr = itemId.toString();
        const has = current.some((id) => id.toString() === idStr);
        return {
          ...n,
          menuItemIds: has ? current.filter((id) => id.toString() !== idStr) : [...current, itemId],
        };
      })
    );
  };

  const selectAllCategory = (nodeId, categoryItems) => {
    setNodes((prev) =>
      prev.map((n) => {
        if (n.id !== nodeId) return n;
        const current = new Set((n.menuItemIds || []).map((id) => id.toString()));
        categoryItems.forEach((item) => current.add(item._id.toString()));
        return { ...n, menuItemIds: [...current] };
      })
    );
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    setSaved(false);
    try {
      await axios.put(putUrl, { enabled, rootChildren, nodes });
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err?.response?.data?.error || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const getSelectedItemNames = (node) => {
    if (!node.menuItemIds?.length) return [];
    return node.menuItemIds
      .map((id) => menuItems.find((i) => i._id.toString() === id.toString()))
      .filter(Boolean)
      .map((i) => i.name);
  };

  const renderNode = (nodeId, depth, parentIndex = 0) => {
    const node = nodeMap.get(nodeId);
    if (!node) return null;

    const isBranch = Array.isArray(node.children); // has children array (even if empty = still a branch)
    const isLeaf = !isBranch && Array.isArray(node.menuItemIds);
    const isNew = !isBranch && !isLeaf; // neither branch nor leaf yet — show choice
    const isExpanded = expandedNodes.has(nodeId);
    const itemCount = node.menuItemIds?.length || 0;
    const childCount = node.children?.length || 0;
    const canAddChild = depth < 4;
    const emoji = getEmoji(parentIndex);
    const selectedNames = getSelectedItemNames(node);

    return (
      <div key={nodeId} className={`rounded-2xl border-2 bg-white shadow-sm transition-all ${isExpanded ? 'border-primary-300 shadow-md' : 'border-gray-200'}`}>
        {/* Node header */}
        <div
          className="flex items-center gap-3 p-4 cursor-pointer"
          onClick={() => setExpandedNodes((prev) => {
            const next = new Set(prev);
            if (next.has(nodeId)) next.delete(nodeId);
            else next.add(nodeId);
            return next;
          })}
        >
          <span className="text-2xl">{emoji}</span>
          <div className="flex-1 min-w-0">
            <input
              placeholder="Enter name (e.g. Ice Cream, Shakes, Sides...)"
              value={node.label}
              onChange={(e) => {
                e.stopPropagation();
                updateNode(nodeId, { label: e.target.value });
              }}
              onClick={(e) => e.stopPropagation()}
              className="w-full rounded-lg border-0 bg-transparent px-0 py-1 text-base font-bold text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-0"
            />
            {/* Status line */}
            <p className="text-xs text-gray-400 mt-0.5">
              {isBranch
                ? childCount > 0
                  ? `${childCount} sub-${childCount === 1 ? 'category' : 'categories'} inside`
                  : 'Add sub-categories inside'
                : isLeaf
                  ? itemCount > 0
                    ? `${itemCount} ${itemCount === 1 ? 'item' : 'items'} selected`
                    : 'No items selected yet'
                  : 'Click to set up'
              }
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeNode(nodeId);
              }}
              className="rounded-lg p-1.5 text-gray-400 hover:bg-red-50 hover:text-red-500 transition"
              title="Remove"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
            </button>
            <svg className={`h-4 w-4 text-gray-400 transition-transform ${isExpanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
            </svg>
          </div>
        </div>

        {/* Expanded content */}
        {isExpanded && (
          <div className="border-t border-gray-100 p-4">
            {/* Choice: sub-categories or items */}
            {isNew && !isBranch && itemCount === 0 && (
              <div className="mb-4">
                <p className="text-sm font-semibold text-gray-700 mb-3">What does this contain?</p>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setNodeAsCategory(nodeId)}
                    className="flex-1 rounded-xl border-2 border-gray-200 p-4 text-center hover:border-primary-400 hover:bg-primary-50 transition"
                  >
                    <span className="text-2xl block mb-1">📂</span>
                    <span className="text-sm font-bold text-gray-700">Sub-categories</span>
                    <span className="text-xs text-gray-400 block mt-0.5">e.g. Kulfi, Sundae, Cone</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setNodeAsItems(nodeId)}
                    className="flex-1 rounded-xl border-2 border-gray-200 p-4 text-center hover:border-primary-400 hover:bg-primary-50 transition"
                  >
                    <span className="text-2xl block mb-1">🍽️</span>
                    <span className="text-sm font-bold text-gray-700">Menu items</span>
                    <span className="text-xs text-gray-400 block mt-0.5">Pick items customers will see</span>
                  </button>
                </div>
              </div>
            )}

            {/* Branch: show sub-categories */}
            {isBranch && (
              <div className="space-y-3">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Sub-categories</p>
                <div className="ml-2 space-y-3">
                  {node.children.map((childId, ci) => renderNode(childId, depth + 1, ci))}
                </div>
                {canAddChild ? (
                  <button
                    type="button"
                    onClick={() => addChildNode(nodeId)}
                    className="flex items-center gap-2 rounded-xl border-2 border-dashed border-gray-300 px-4 py-3 text-sm font-medium text-gray-500 hover:border-primary-400 hover:text-primary-600 transition w-full"
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                    </svg>
                    Add sub-category
                  </button>
                ) : (
                  <p className="text-xs text-amber-600 bg-amber-50 rounded-lg px-3 py-2">
                    Maximum 4 levels deep reached. You can add items to existing categories instead.
                  </p>
                )}
              </div>
            )}

            {/* Leaf: show item picker */}
            {isLeaf && !isNew && (
              <div>
                <div className="flex items-center justify-between mb-3">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                    Pick menu items customers will see
                  </p>
                  <button
                    type="button"
                    onClick={() => setNodeAsCategory(nodeId)}
                    className="text-xs text-primary-600 hover:underline"
                  >
                    Switch to sub-categories instead
                  </button>
                </div>

                {/* Selected items preview */}
                {selectedNames.length > 0 && (
                  <div className="mb-3 rounded-lg bg-green-50 border border-green-200 px-3 py-2">
                    <p className="text-xs font-medium text-green-800">
                      {selectedNames.length} {selectedNames.length === 1 ? 'item' : 'items'} selected: {selectedNames.slice(0, 5).join(', ')}
                      {selectedNames.length > 5 && ` +${selectedNames.length - 5} more`}
                    </p>
                  </div>
                )}

                {/* Search */}
                <div className="relative mb-3">
                  <svg className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  <input
                    placeholder="Search items..."
                    value={itemSearch}
                    onChange={(e) => setItemSearch(e.target.value)}
                    className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm focus:border-primary-400 focus:outline-none"
                  />
                </div>

                {/* Items grouped by category */}
                <div className="max-h-80 overflow-y-auto space-y-4 rounded-lg border border-gray-200 p-3">
                  {Object.entries(menuByCategory).map(([cat, items]) => {
                    const filtered = itemSearch
                      ? items.filter((i) => i.name.toLowerCase().includes(itemSearch.toLowerCase()))
                      : items;
                    if (filtered.length === 0) return null;

                    const allSelected = filtered.every((item) =>
                      (node.menuItemIds || []).some((id) => id.toString() === item._id.toString())
                    );

                    return (
                      <div key={cat}>
                        <div className="flex items-center justify-between mb-1.5">
                          <p className="text-xs font-bold text-gray-600 uppercase">{cat}</p>
                          <button
                            type="button"
                            onClick={() => {
                              if (allSelected) {
                                // Deselect all in this category
                                const catIds = new Set(filtered.map((i) => i._id.toString()));
                                setNodes((prev) =>
                                  prev.map((n) =>
                                    n.id === nodeId
                                      ? { ...n, menuItemIds: (n.menuItemIds || []).filter((id) => !catIds.has(id.toString())) }
                                      : n
                                  )
                                );
                              } else {
                                selectAllCategory(nodeId, filtered);
                              }
                            }}
                            className="text-xs text-primary-600 hover:underline"
                          >
                            {allSelected ? 'Deselect all' : 'Select all'}
                          </button>
                        </div>
                        <div className="space-y-0.5">
                          {filtered.map((item) => {
                            const selected = (node.menuItemIds || []).some(
                              (id) => id.toString() === item._id.toString()
                            );
                            return (
                              <label
                                key={item._id}
                                className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 transition ${
                                  selected ? 'bg-primary-50 border border-primary-200' : 'hover:bg-gray-50 border border-transparent'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  onChange={() => toggleMenuItem(nodeId, item._id)}
                                  className="h-4 w-4 accent-primary-600 rounded"
                                />
                                <span
                                  className={`h-3 w-3 shrink-0 rounded-sm border ${
                                    item.isVeg ? 'border-green-600 bg-green-600' : 'border-red-600 bg-red-600'
                                  }`}
                                  style={{ clipPath: item.isVeg ? 'circle(40%)' : 'none' }}
                                />
                                <span className={`text-sm ${selected ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
                                  {item.name}
                                </span>
                                <span className="ml-auto text-xs text-gray-400 tabular-nums">₹{item.price}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* If leaf and isNew — already showed the choice buttons above */}
            {isLeaf && isNew && (
              <p className="text-xs text-gray-400 mt-2">
                Choose whether this category has sub-categories (like Kulfi, Sundae) or directly shows menu items.
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  if (loading) return <div className="p-8 text-gray-500">Loading...</div>;

  return (
    <div className="space-y-6">
      {/* Enable toggle */}
      <label className="flex cursor-pointer items-center gap-3">
        <div
          className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
            enabled ? 'bg-primary-600' : 'bg-gray-300'
          }`}
          onClick={() => setEnabled(!enabled)}
        >
          <span
            className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
              enabled ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </div>
        <span className="text-sm font-semibold text-gray-700">{enableLabel}</span>
      </label>

      {enabled && (
        <>
          {/* Empty state */}
          {rootChildren.length === 0 && (
            <div className="rounded-2xl border-2 border-dashed border-gray-300 bg-gray-50 p-8 text-center">
              <span className="text-4xl block mb-3">🗂️</span>
              <h3 className="text-lg font-bold text-gray-700 mb-2">Build your ordering flow</h3>
              <p className="text-sm text-gray-500 mb-1">
                Create categories that guide customers step by step.
              </p>
              <p className="text-sm text-gray-400 mb-6">
                Example: <span className="font-medium text-gray-600">Ice Cream → Kulfi → Dry Fruit Kulfi, Malai Kulfi</span>
              </p>
              <button
                type="button"
                onClick={addRootNode}
                className="inline-flex items-center gap-2 rounded-xl bg-primary-600 px-6 py-3 text-sm font-bold text-white hover:bg-primary-700 transition"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
                Add first category
              </button>
            </div>
          )}

          {/* Nodes */}
          {rootChildren.length > 0 && (
            <div className="space-y-3">
              {rootChildren.map((nodeId, i) => renderNode(nodeId, 1, i))}

              <button
                type="button"
                onClick={addRootNode}
                className="flex items-center gap-2 rounded-xl border-2 border-dashed border-gray-300 px-4 py-3 text-sm font-medium text-gray-500 hover:border-primary-400 hover:text-primary-600 transition w-full"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
                </svg>
                Add another category
              </button>
            </div>
          )}
        </>
      )}

      {error && (
        <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3">
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}
      {saved && (
        <div className="rounded-lg bg-green-50 border border-green-200 px-4 py-3">
          <p className="text-sm text-green-700 font-medium">Saved successfully!</p>
        </div>
      )}

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="rounded-xl bg-primary-600 px-8 py-3 text-sm font-bold text-white hover:bg-primary-700 disabled:opacity-50 transition"
      >
        {saving ? 'Saving...' : 'Save Flow'}
      </button>
    </div>
  );
}
