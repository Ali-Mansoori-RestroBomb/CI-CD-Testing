import { useState, useEffect, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Button from '../../components/ui/Button.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Card from '../../components/ui/Card.jsx';
import EmptyState from '../../components/ui/EmptyState.jsx';
import Skeleton from '../../components/ui/Skeleton.jsx';
import Input from '../../components/ui/Input.jsx';
import { IconOrders } from '../../components/icons/index.jsx';
import useCartHandoff from '../../hooks/useCartHandoff.js';
import { CART_SURFACES } from '../../services/cartHandoff.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import { channelFor, itemAllowedIn, hiddenHint } from '../../utils/serviceTypes.js';
import { isChannelItem, channelVariant, channelPrice } from '../../utils/channelPrice.js';
import { getLabels } from '../../utils/labels.js';
import ServingArrangement from '../../components/orders/ServingArrangement.jsx';
import { getDeviceId } from '../../services/offlineDevice.js';

function CartLine({ line, onQtyChange, onRemove }) {
  const lineKey = `${line.menuItemId}-${line.variantKey ?? line.price}`;
  return (
    <div className="flex items-center justify-between gap-2 border-b border-gray-100 py-2 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="font-medium text-gray-900">{line.name}{line.variantLabel ? ` (${line.variantLabel})` : ''}</p>
        {line.instructions && (
          <p className="text-xs text-gray-500">{line.instructions}</p>
        )}
      </div>
      <div className="flex items-center gap-2">
        <input
          type="number"
          min={1}
          max={99}
          value={line.quantity}
          onChange={(e) => onQtyChange(line.menuItemId, Math.max(1, parseInt(e.target.value, 10) || 1), line.variantKey)}
          className="w-14 rounded border border-gray-300 px-2 py-1 text-center text-sm"
        />
        <span className="w-16 text-right text-sm font-medium text-gray-700">
          ₹{(line.price * line.quantity).toFixed(0)}
        </span>
        <button
          type="button"
          onClick={() => onRemove(line.menuItemId, line.variantKey)}
          className="text-gray-400 hover:text-red-600"
          aria-label="Remove"
        >
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
          </svg>
        </button>
      </div>
    </div>
  );
}

export default function TakeOrderPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const serviceTypesOn = restaurant?.flags?.menuServiceTypes === true;
  const restaurantId = user?.restaurantId;
  const labels = getLabels(restaurant?.segment);

  const tableIdFromUrl = searchParams.get('tableId') || '';

  const [mode, setMode] = useState(tableIdFromUrl ? 'table' : 'table');
  const [tables, setTables] = useState([]);
  const [items, setItems] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [lastOrderNumber, setLastOrderNumber] = useState('');

  const [selectedTableId, setSelectedTableId] = useState(tableIdFromUrl || '');
  const [counterName, setCounterName] = useState('');
  const [counterPhone, setCounterPhone] = useState('');
  const [isTakeaway, setIsTakeaway] = useState(false);
  const [cart, setCart] = useState([]);
  const [courseOverrides, setCourseOverrides] = useState({});
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [vegFilter, setVegFilter] = useState('');

  useEffect(() => {
    if (tableIdFromUrl) setSelectedTableId(tableIdFromUrl);
  }, [tableIdFromUrl]);

  /**
   * The cart travels to the hub when the network drops mid-order, and comes back
   * out of the URL fragment on arrival. The switch is automatic and has no
   * countdown (spec §3), so without this whoever is punching loses the order they
   * were halfway through.
   *
   * This screen carries more than a list of items: which TABLE the order is for,
   * the counter customer row, the takeaway channel, and any per-item course
   * overrides. Hand back less than that and the restore is worse than useless —
   * the items reappear pointed at no table, and someone rings them up against the
   * wrong one.
   */
  useCartHandoff(
    CART_SURFACES.takeOrder,
    { items: cart, mode, selectedTableId, counterName, counterPhone, isTakeaway, courseOverrides },
    useCallback((handed) => {
      setCart(handed.items || []);
      if (handed.mode) setMode(handed.mode);
      setSelectedTableId(handed.selectedTableId || '');
      setCounterName(handed.counterName || '');
      setCounterPhone(handed.counterPhone || '');
      setIsTakeaway(!!handed.isTakeaway);
      setCourseOverrides(handed.courseOverrides || {});
    }, []),
  );

  const fetchTables = useCallback(() => {
    if (!restaurantId) return;
    axios
      .get(`/restaurants/${restaurantId}/tables/for-order`)
      .then(({ data }) => setTables(data))
      .catch(() => setError('Failed to load tables'));
  }, [restaurantId]);

  const fetchMenu = useCallback(() => {
    if (!restaurantId) return;
    Promise.all([
      axios.get(`/restaurants/${restaurantId}/menu/order-items`, { params: { isAvailable: 'true' } }),
      axios.get(`/restaurants/${restaurantId}/menu/order-categories`),
    ])
      .then(([itemsRes, catRes]) => {
        setItems(itemsRes.data);
        setCategories(catRes.data);
      })
      .catch(() => setError('Failed to load menu'))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  useEffect(() => {
    fetchTables();
  }, [fetchTables]);

  useEffect(() => {
    fetchMenu();
  }, [fetchMenu]);

  const addToCart = (item, quantity = 1, price = null, instructions = '', variantKey = null, variantLabel = null) => {
    const p = price != null ? price : item.price;
    const vKey = variantKey ?? null;
    setCart((prev) => {
      const existing = prev.find(
        (c) => (c.menuItemId?.toString?.() ?? c.menuItemId) === (item._id?.toString?.() ?? item._id) && (c.variantKey ?? null) === vKey
      );
      if (existing) {
        return prev.map((c) =>
          (c.menuItemId?.toString?.() ?? c.menuItemId) === (item._id?.toString?.() ?? item._id) && (c.variantKey ?? null) === vKey
            ? { ...c, quantity: c.quantity + quantity, instructions: instructions || c.instructions }
            : c
        );
      }
      return [
        ...prev,
        {
          menuItemId: item._id,
          name: item.name,
          price: p,
          quantity,
          instructions,
          variantKey: vKey ?? undefined,
          variantLabel: variantLabel ?? undefined,
        },
      ];
    });
  };

  const updateCartQty = (menuItemId, quantity, variantKey = null) => {
    setCart((prev) =>
      prev
        .map((c) =>
          (c.menuItemId?.toString?.() ?? c.menuItemId) === (menuItemId?.toString?.() ?? menuItemId) && (c.variantKey ?? null) === (variantKey ?? null)
            ? { ...c, quantity }
            : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const removeFromCart = (menuItemId, variantKey = null) => {
    setCart((prev) =>
      prev.filter(
        (c) =>
          (c.menuItemId?.toString?.() ?? c.menuItemId) !== (menuItemId?.toString?.() ?? menuItemId) ||
          (c.variantKey ?? null) !== (variantKey ?? null)
      )
    );
  };

  const subtotal = cart.reduce((sum, c) => sum + c.price * c.quantity, 0);

  const handleSubmit = (e) => {
    e.preventDefault();
    const isCounter = mode === 'counter';
    if (!restaurantId || (!isCounter && !selectedTableId)) {
      setError(isCounter ? 'Something went wrong' : 'Please select a table');
      return;
    }
    if (cart.length === 0) {
      setError('Add at least one item');
      return;
    }
    setError('');
    setSubmitting(true);
    const payload = {
      items: cart.map((c) => ({
        menuItemId: c.menuItemId,
        quantity: c.quantity,
        price: c.price,
        variantKey: c.variantKey ?? undefined,
        variantLabel: c.variantLabel ?? undefined,
        instructions: c.instructions || undefined,
        courseOrder: courseOverrides[`${c.menuItemId}-${c.variantKey ?? ''}`] ?? undefined,
      })),
      // Which till rang this. Counter orders share one table, so the device is the
      // only thing that can tell the Main counter from the Toy shop when the bill
      // needs to print at the right one.
      deviceId: getDeviceId(),
    };
    if (isCounter) {
      payload.orderType = 'counter';
      payload.isTakeaway = isTakeaway;
      if (counterName.trim()) payload.customerName = counterName.trim();
      if (counterPhone.trim()) payload.customerPhone = counterPhone.trim();
    } else {
      payload.tableId = selectedTableId;
    }
    axios
      .post(`/restaurants/${restaurantId}/orders/manual`, payload)
      .then(({ data }) => {
        const orderNum = data?.orderNumber || '';
        if (isCounter && orderNum) {
          setLastOrderNumber(orderNum);
          setSuccess(`Order placed — Token #${orderNum}`);
        } else {
          setSuccess('Order placed.');
        }
        setCart([]);
        setCourseOverrides({});
        setCounterName('');
        setCounterPhone('');
        setIsTakeaway(false);
        if (!isCounter) {
          setTimeout(() => {
            setSuccess('');
            navigate('/table-map');
          }, 1500);
        }
      })
      .catch((err) => setError(err.response?.data?.error || 'Failed to place order'))
      .finally(() => setSubmitting(false));
  };

  // This page always posts orderType 'counter'; its unchecked state is labelled
  // "Counter pickup", which is eat-in for the cafe and QSR segments it serves.
  const serviceChannel = channelFor({ isTakeaway });
  // Two-valued pricing channel, separate from the three-valued service channel.
  const pricingChannel = isTakeaway ? 'takeaway' : 'dinein';

  const filteredItems = items.filter((i) => {
    const matchChannel = !serviceTypesOn || itemAllowedIn(i, serviceChannel);
    const matchSearch =
      !searchQuery.trim() ||
      (i.name && i.name.toLowerCase().includes(searchQuery.trim().toLowerCase())) ||
      (i.description && i.description.toLowerCase().includes(searchQuery.trim().toLowerCase()));
    const matchCategory = !categoryFilter || i.category === categoryFilter;
    const matchVeg =
      !vegFilter ||
      (vegFilter === 'veg' && i.isVeg === true) ||
      (vegFilter === 'nonveg' && i.isVeg === false);
    return matchChannel && matchSearch && matchCategory && matchVeg;
  });

  const hiddenCount = serviceTypesOn
    ? items.filter((i) => !itemAllowedIn(i, serviceChannel)).length
    : 0;

  const itemsByCategory =
    categories.length && !searchQuery.trim()
      ? categories
          .filter((cat) => !categoryFilter || cat === categoryFilter)
          .map((cat) => ({ name: cat, items: filteredItems.filter((i) => i.category === cat) }))
          .filter((g) => g.items.length > 0)
      : [{ name: searchQuery.trim() ? 'Results' : '', items: filteredItems }].filter((g) => g.items.length > 0);

  if (!restaurantId) return null;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title={labels.takeOrder}
        description={mode === 'counter' ? 'Counter walk-in order — no table needed.' : `Select a ${labels.table.toLowerCase()} and add items. Session starts automatically if the ${labels.table.toLowerCase()} is free.`}
      />

      <div className="mb-4 flex gap-1 rounded-lg border border-gray-200 bg-gray-50 p-1">
        <button
          type="button"
          onClick={() => { setMode('table'); setLastOrderNumber(''); setSuccess(''); }}
          className={`flex-1 rounded-md px-4 py-2 text-sm font-medium transition ${mode === 'table' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
        >
          {labels.tables}
        </button>
        <button
          type="button"
          onClick={() => { setMode('counter'); setLastOrderNumber(''); setSuccess(''); }}
          className={`flex-1 rounded-md px-4 py-2 text-sm font-medium transition ${mode === 'counter' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-700'}`}
        >
          Counter
        </button>
      </div>

      {error && (
        <Alert variant="error" className="mb-4" onDismiss={() => setError('')}>
          {error}
        </Alert>
      )}
      {success && (
        <Alert variant="success" className="mb-4">
          {success}
        </Alert>
      )}

      {mode === 'counter' && lastOrderNumber && !cart.length && (
        <Card className="mb-4 text-center">
          <p className="text-sm text-gray-500">Token number</p>
          <p className="text-4xl font-bold text-primary-600">#{lastOrderNumber}</p>
          <p className="mt-1 text-sm text-gray-500">{isTakeaway ? 'Takeaway' : 'Counter pickup'}</p>
          <Button variant="secondary" className="mt-3" onClick={() => { setLastOrderNumber(''); setSuccess(''); }}>
            New order
          </Button>
        </Card>
      )}

      <form onSubmit={handleSubmit} className="space-y-6">
        {mode === 'table' ? (
          <Card>
            <label className="mb-2 block text-sm font-medium text-gray-700">{labels.table}</label>
            <select
              value={selectedTableId}
              onChange={(e) => setSelectedTableId(e.target.value)}
              className="w-full max-w-xs rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
              required
            >
              <option value="">Select {labels.table.toLowerCase()}</option>
              {tables.map((t) => (
                <option key={t._id} value={t._id}>
                  {labels.table} {t.tableNumber}
                  {t.label ? ` — ${t.label}` : ''}
                </option>
              ))}
            </select>
          </Card>
        ) : (
          <Card>
            <div className="flex flex-wrap gap-4">
              <div className="min-w-0 flex-1">
                <label className="mb-1 block text-sm font-medium text-gray-700">Customer name</label>
                <Input value={counterName} onChange={(e) => setCounterName(e.target.value)} placeholder="Optional" />
              </div>
              <div className="min-w-0 flex-1">
                <label className="mb-1 block text-sm font-medium text-gray-700">Phone</label>
                <Input value={counterPhone} onChange={(e) => setCounterPhone(e.target.value)} placeholder="Optional" />
              </div>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm text-gray-700">
              <input type="checkbox" checked={isTakeaway} onChange={(e) => setIsTakeaway(e.target.checked)} className="rounded border-gray-300 text-primary-600 focus:ring-primary-500" />
              Takeaway
            </label>
          </Card>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <h2 className="mb-3 text-lg font-semibold text-gray-900">Menu</h2>
            {!loading && items.length > 0 && (
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <Input
                    type="search"
                    placeholder="Search by name or description…"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="w-full"
                    aria-label="Search menu"
                  />
                </div>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
                  aria-label="Filter by category"
                >
                  <option value="">All categories</option>
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                <select
                  value={vegFilter}
                  onChange={(e) => setVegFilter(e.target.value)}
                  className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20"
                  aria-label="Filter by type"
                >
                  <option value="">All</option>
                  <option value="veg">Veg</option>
                  <option value="nonveg">Non-veg</option>
                </select>
              </div>
            )}
            {loading ? (
              <div className="space-y-2">
                {[1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-14 w-full rounded-lg" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <EmptyState
                icon={<IconOrders />}
                title="No menu items"
                description="Add items in Menu or ensure some are available."
              />
            ) : filteredItems.length === 0 ? (
              <p className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-6 text-center text-sm text-gray-600">
                No items match your search or filters. Try a different term or clear filters.
              </p>
            ) : (
              <div className="space-y-4">
                {itemsByCategory.map((group) => (
                  <div key={group.name || 'other'}>
                    {group.name && (
                      <h3 className="mb-2 text-sm font-medium text-gray-500">{group.name}</h3>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {group.items.map((item) => {
                        // Channel prices are resolved from the Takeaway toggle,
                        // never offered as a variant to pick.
                        const hasVariants = item.priceVariants?.length > 0 && !isChannelItem(item);
                        return (
                          <div key={item._id} className="flex flex-col gap-1">
                            {hasVariants ? (
                              <>
                                <span className="text-sm font-medium text-gray-900">{item.name}</span>
                                <div className="flex flex-wrap gap-1.5">
                                  {item.priceVariants.map((v) => (
                                    <button
                                      key={v.key}
                                      type="button"
                                      onClick={() => {
                                        addToCart(item, 1, v.price, '', v.key, v.label);
                                      }}
                                      className="rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-left text-xs shadow-sm transition hover:border-primary-300 hover:bg-primary-50"
                                    >
                                      {v.label} — ₹{v.price}
                                    </button>
                                  ))}
                                </div>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  const v = channelVariant(item, pricingChannel);
                                  if (v) addToCart(item, 1, channelPrice(item, pricingChannel), '', v.key, v.label);
                                  else addToCart(item);
                                }}
                                className="rounded-lg border border-gray-200 bg-white px-3 py-2 text-left text-sm shadow-sm transition hover:border-primary-300 hover:bg-primary-50"
                              >
                                <span className="font-medium text-gray-900">{item.name}</span>
                                <span className="ml-2 text-gray-600">₹{channelPrice(item, pricingChannel) ?? item.price}</span>
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {/* Names the CURRENT channel, so a missing dish reads as "wrong
                mode" rather than "someone deleted it". */}
            {hiddenCount > 0 && (
              <p className="pt-3 text-xs text-gray-500">{hiddenHint(hiddenCount, serviceChannel)}</p>
            )}
          </div>

          <Card>
            <h2 className="mb-3 text-lg font-semibold text-gray-900">Order</h2>
            {cart.length === 0 ? (
              <p className="py-4 text-sm text-gray-500">Add items from the menu.</p>
            ) : (
              <>
                <div className="max-h-64 overflow-y-auto">
                  {cart.map((line) => (
                    <CartLine
                      key={`${line.menuItemId}-${line.variantKey ?? line.price}`}
                      line={line}
                      onQtyChange={updateCartQty}
                      onRemove={removeFromCart}
                    />
                  ))}
                </div>
                <div className="mt-3">
                  <ServingArrangement
                    cart={cart}
                    menuItems={items}
                    courseOverrides={courseOverrides}
                    onCourseChange={setCourseOverrides}
                  />
                </div>
                <div className="mt-4 border-t border-gray-200 pt-4">
                  <div className="flex justify-between text-lg font-semibold text-gray-900">
                    <span>Subtotal</span>
                    <span>₹{subtotal.toFixed(0)}</span>
                  </div>
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  className="mt-4 w-full"
                  loading={submitting}
                  disabled={cart.length === 0 || (mode === 'table' && !selectedTableId)}
                >
                  {mode === 'counter' ? 'Place counter order' : 'Place order'}
                </Button>
              </>
            )}
          </Card>
        </div>
      </form>
    </div>
  );
}
