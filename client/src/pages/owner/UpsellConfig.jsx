import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import Card from '../../components/ui/Card.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';

const ALL_CATEGORIES = '';
const CHEVRON_DOWN = 'M19 9l-7 7-7-7';
const CHEVRON_RIGHT = 'M9 5l7 7-7 7';

function groupByCategory(items, categoryOrder = []) {
  const map = {};
  items.forEach((it) => {
    const cat = it.category || 'Other';
    if (!map[cat]) map[cat] = [];
    map[cat].push(it);
  });
  const ordered = categoryOrder.length
    ? categoryOrder.filter((c) => map[c]).concat(Object.keys(map).filter((c) => !categoryOrder.includes(c)).sort())
    : Object.keys(map).sort();
  return ordered.map((cat) => ({ category: cat, items: map[cat] }));
}

function CollapsibleHeader({ label, count, isOpen, onToggle, action }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="flex w-full items-center justify-between rounded-lg py-2.5 pr-2 text-left text-sm font-medium text-gray-800 hover:bg-gray-100 transition-colors"
    >
      <span className="flex items-center gap-2">
        <svg
          className="h-4 w-4 shrink-0 text-gray-500 transition-transform"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path strokeLinecap="round" strokeLinejoin="round" d={isOpen ? CHEVRON_DOWN : CHEVRON_RIGHT} />
        </svg>
        {label}
        {count != null && count > 0 && (
          <span className="rounded-full bg-gray-200 px-2 py-0.5 text-xs text-gray-600">{count}</span>
        )}
      </span>
      {action && <span onClick={(e) => e.stopPropagation()}>{action}</span>}
    </button>
  );
}

export default function UpsellConfig() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [intelligence, setIntelligence] = useState(null);
  const [loading, setLoading] = useState(true);
  const [intelLoading, setIntelLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState(ALL_CATEGORIES);

  const [intelligenceOpen, setIntelligenceOpen] = useState(false);
  const [intelBestOpen, setIntelBestOpen] = useState(true);
  const [intelNotSellingOpen, setIntelNotSellingOpen] = useState(true);
  const [intelBestByCatOpen, setIntelBestByCatOpen] = useState(true);
  const [intelCategoryOpen, setIntelCategoryOpen] = useState({});
  const [menuCategoryOpen, setMenuCategoryOpen] = useState({});
  const [menuExpandAll, setMenuExpandAll] = useState(false);

  const toggleCategory = (stateSetter, key) => {
    stateSetter((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  useEffect(() => {
    if (!restaurantId) return;
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/menu/items`),
      axios.get(`/restaurants/${restaurantId}/menu/categories`),
      axios.get(`/restaurants/${restaurantId}/menu/upsell-intelligence`).catch(() => ({ data: null })),
    ])
      .then(([itemsRes, catRes, intelRes]) => {
        setItems(Array.isArray(itemsRes.data) ? itemsRes.data : []);
        setCategories(Array.isArray(catRes.data) ? catRes.data : []);
        setIntelligence(intelRes?.data || null);
      })
      .catch(() => setError('Failed to load menu'))
      .finally(() => {
        setLoading(false);
        setIntelLoading(false);
      });
  }, [restaurantId]);

  useEffect(() => {
    const ids = restaurant?.settings?.upsell?.priorityItemIds;
    if (Array.isArray(ids)) {
      setSelectedIds(new Set(ids.map((id) => (id && id.toString ? id.toString() : String(id)))));
    } else {
      setSelectedIds(new Set());
    }
  }, [restaurant?.settings?.upsell?.priorityItemIds]);

  const toggle = (itemId) => {
    const id = itemId?.toString?.() ?? String(itemId);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const addAll = (itemList) => {
    if (!Array.isArray(itemList)) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      itemList.forEach((it) => {
        const id = it._id?.toString?.() ?? it._id;
        if (id) next.add(id);
      });
      return next;
    });
  };

  const filteredItems = useMemo(() => {
    let list = items;
    const q = (search || '').trim().toLowerCase();
    if (q) {
      list = list.filter(
        (item) =>
          (item.name && item.name.toLowerCase().includes(q)) ||
          (item.category && item.category.toLowerCase().includes(q))
      );
    }
    if (categoryFilter !== ALL_CATEGORIES) {
      list = list.filter((item) => (item.category || '') === categoryFilter);
    }
    return list;
  }, [items, search, categoryFilter]);

  const filteredByCategory = useMemo(
    () => groupByCategory(filteredItems, categories),
    [filteredItems, categories]
  );

  const intelBestByCategory = useMemo(() => {
    if (!intelligence?.bestSelling?.length) return [];
    return groupByCategory(intelligence.bestSelling, categories);
  }, [intelligence?.bestSelling, categories]);

  const intelNotSellingByCategory = useMemo(() => {
    if (!intelligence?.notSelling?.length) return [];
    return groupByCategory(intelligence.notSelling, categories);
  }, [intelligence?.notSelling, categories]);

  const handleSave = () => {
    if (!restaurantId) return;
    setError('');
    setSaving(true);
    const priorityItemIds = [...selectedIds];
    // BUG-002: this used to send `upsell: { priorityItemIds }` — no other upsell
    // fields — which silently reset enabled/aggressiveness/maxSuggestionsPerOrder/
    // excludedItemIds/customPairings (set on the main Upsell Settings screen) back
    // to nothing on every save here. Spreading the existing upsell object first
    // is the same fix as UpsellSection.jsx already applies for its own save.
    axios
      .patch('/restaurants/me', {
        settings: {
          ...(restaurant?.settings || {}),
          upsell: { ...(restaurant?.settings?.upsell || {}), priorityItemIds },
        },
      })
      .then(({ data }) => {
        setError('');
        const ids = data?.settings?.upsell?.priorityItemIds;
        if (Array.isArray(ids)) {
          setSelectedIds(new Set(ids.map((id) => (id && id.toString ? id.toString() : String(id)))));
        }
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to save'))
      .finally(() => setSaving(false));
  };

  const itemById = useMemo(() => {
    const m = new Map();
    items.forEach((i) => m.set((i._id ?? i).toString(), i));
    return m;
  }, [items]);

  const ItemRow = ({ item, showQuantity }) => {
    const id = item._id?.toString?.() ?? item._id;
    const full = itemById.get(id) || item;
    const price = full?.price ?? item?.price;
    return (
      <label
        key={id}
        className="flex items-center gap-3 rounded-lg border border-gray-200 p-3 hover:bg-gray-50 cursor-pointer"
      >
        <input
          type="checkbox"
          checked={selectedIds.has(id)}
          onChange={() => toggle(item._id)}
          className="h-4 w-4 rounded border-gray-300 text-primary-600"
        />
        <span className="font-medium text-gray-900">{item.name}</span>
        <span className="text-sm text-gray-500 shrink-0">{item.category}</span>
        {showQuantity != null && (
          <span className="text-xs text-gray-400">({showQuantity} sold)</span>
        )}
        {price != null && <span className="text-sm text-gray-600 ml-auto">₹{price}</span>}
      </label>
    );
  };

  const isCategoryOpen = (state, cat, defaultOpen) => {
    if (state[cat] !== undefined) return state[cat];
    return defaultOpen ?? false;
  };

  if (loading) {
    return (
      <div className="p-6">
        <PageHeader title="Waiter upsell" />
        <p className="text-gray-500">Loading menu…</p>
      </div>
    );
  }

  const intelHasData =
    intelligence &&
    (intelligence.bestSelling?.length > 0 ||
      intelligence.notSelling?.length > 0 ||
      intelligence.bestByCategory?.length > 0);

  return (
    <div className="p-6">
      <PageHeader
        title="Waiter upsell"
        description="Choose which items the AI waiter should suggest first. Use intelligence by category or browse and filter the full menu."
      />
      <Link to="/menu" className="text-sm text-primary-600 hover:underline mb-4 inline-block">
        ← Back to Menu
      </Link>
      {error && (
        <Alert variant="error" className="mb-4" onDismiss={() => setError('')}>
          {error}
        </Alert>
      )}

      {/* Intelligence – collapsible, grouped by category */}
      <Card className="mb-6">
        <CollapsibleHeader
          label="Intelligence (last 90 days)"
          count={intelHasData ? (intelligence.bestSelling?.length || 0) + (intelligence.notSelling?.length || 0) + (intelligence.bestByCategory?.length || 0) : 0}
          isOpen={intelligenceOpen}
          onToggle={() => setIntelligenceOpen((o) => !o)}
        />
        {intelligenceOpen && (
          <div className="border-t border-gray-100 pt-3 mt-1">
            <p className="text-sm text-gray-600 mb-4">
              Suggestions by category: best sellers, not selling (push these), and best per category. Expand a category to select items.
            </p>
            {intelLoading ? (
              <p className="text-sm text-gray-500 py-2">Loading suggestions…</p>
            ) : !intelHasData ? (
              <p className="text-sm text-gray-500 py-2">No order data yet. Use the menu below to set upsell priorities.</p>
            ) : (
              <div className="space-y-4">
                {/* Best selling by category */}
                {intelBestByCategory.length > 0 && (
                  <div className="rounded-lg border border-gray-200 bg-gray-50/50">
                    <CollapsibleHeader
                      label="Best selling"
                      count={intelligence.bestSelling?.length || 0}
                      isOpen={intelBestOpen}
                      onToggle={() => setIntelBestOpen((o) => !o)}
                      action={
                        <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); addAll(intelligence.bestSelling); }}>
                          Add all
                        </Button>
                      }
                    />
                    {intelBestOpen && (
                      <div className="px-2 pb-2 space-y-1">
                        {intelBestByCategory.map(({ category, items: catItems }) => {
                          const open = isCategoryOpen(intelCategoryOpen, `best-${category}`, true);
                          return (
                            <div key={category} className="rounded border border-gray-200 bg-white overflow-hidden">
                              <CollapsibleHeader
                                label={category}
                                count={catItems.length}
                                isOpen={open}
                                onToggle={() => toggleCategory(setIntelCategoryOpen, `best-${category}`)}
                                action={
                                  <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); addAll(catItems); }}>
                                    Add all
                                  </Button>
                                }
                              />
                              {open && (
                                <div className="px-3 pb-2 grid gap-2 sm:grid-cols-2">
                                  {catItems.map((it) => (
                                    <ItemRow key={it._id} item={it} showQuantity={it.quantity} />
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Not selling by category */}
                {intelNotSellingByCategory.length > 0 && (
                  <div className="rounded-lg border border-gray-200 bg-gray-50/50">
                    <CollapsibleHeader
                      label="Not selling – good to push"
                      count={intelligence.notSelling?.length || 0}
                      isOpen={intelNotSellingOpen}
                      onToggle={() => setIntelNotSellingOpen((o) => !o)}
                      action={
                        <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); addAll(intelligence.notSelling); }}>
                          Add all
                        </Button>
                      }
                    />
                    {intelNotSellingOpen && (
                      <div className="px-2 pb-2 space-y-1">
                        {intelNotSellingByCategory.map(({ category, items: catItems }) => {
                          const open = isCategoryOpen(intelCategoryOpen, `not-${category}`, true);
                          return (
                            <div key={category} className="rounded border border-gray-200 bg-white overflow-hidden">
                              <CollapsibleHeader
                                label={category}
                                count={catItems.length}
                                isOpen={open}
                                onToggle={() => toggleCategory(setIntelCategoryOpen, `not-${category}`)}
                                action={
                                  <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); addAll(catItems); }}>
                                    Add all
                                  </Button>
                                }
                              />
                              {open && (
                                <div className="px-3 pb-2 grid gap-2 sm:grid-cols-2">
                                  {catItems.map((it) => (
                                    <ItemRow key={it._id} item={it} />
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Best per category (by occasion) */}
                {intelligence.bestByCategory?.length > 0 && (
                  <div className="rounded-lg border border-gray-200 bg-gray-50/50">
                    <CollapsibleHeader
                      label="Best per category (by occasion)"
                      count={intelligence.bestByCategory.length}
                      isOpen={intelBestByCatOpen}
                      onToggle={() => setIntelBestByCatOpen((o) => !o)}
                      action={
                        <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); addAll(intelligence.bestByCategory); }}>
                          Add all
                        </Button>
                      }
                    />
                    {intelBestByCatOpen && (
                      <div className="px-3 pb-2 grid gap-2 sm:grid-cols-2">
                        {intelligence.bestByCategory.map((it) => (
                          <ItemRow key={it._id} item={it} showQuantity={it.quantity} />
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* All menu – search, filter, grouped by category, collapsible */}
      <Card className="mb-6">
        <h3 className="text-base font-semibold text-gray-900 mb-2">All menu – by category</h3>
        <p className="text-sm text-gray-600 mb-4">
          Search or filter, then expand categories (Breads, Beverages, etc.) to select items. Use &quot;Expand all&quot; to open every category.
        </p>
        <div className="flex flex-wrap gap-3 mb-4">
          <input
            type="search"
            placeholder="Search by dish or category…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm w-64 focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
          />
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
          >
            <option value={ALL_CATEGORIES}>All categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const expand = !menuExpandAll;
              const next = {};
              filteredByCategory.forEach(({ category }) => {
                next[category] = expand;
              });
              setMenuCategoryOpen(next);
              setMenuExpandAll(expand);
            }}
          >
            {menuExpandAll ? 'Collapse all' : 'Expand all'}
          </Button>
        </div>
        <div className="max-h-[55vh] overflow-y-auto space-y-2">
          {filteredByCategory.length === 0 ? (
            <p className="text-gray-500 py-4">No items match your search or filter.</p>
          ) : (
            filteredByCategory.map(({ category, items: catItems }) => {
              const open = isCategoryOpen(menuCategoryOpen, category, false);
              return (
                <div key={category} className="rounded-lg border border-gray-200 bg-white overflow-hidden">
                  <CollapsibleHeader
                    label={category}
                    count={catItems.length}
                    isOpen={open}
                    onToggle={() => toggleCategory(setMenuCategoryOpen, category)}
                    action={
                      <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); addAll(catItems); }}>
                        Add all
                      </Button>
                    }
                  />
                  {open && (
                    <div className="px-3 pb-3 space-y-2 border-t border-gray-100">
                      {catItems.map((item) => (
                        <ItemRow key={item._id} item={item} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
        <div className="mt-4 flex justify-end">
          <Button onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      </Card>
    </div>
  );
}
