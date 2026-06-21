// client/src/pages/owner/spotmap/SpotMapPage.jsx
// E7 restructure: single-screen home — spot grid + Add spot + Parked.
// No Spot/Counter toggle. No TAKEAWAY/TOKENS lane.
//
// ui-ux-pro-max guidance:
//   - Flat design: white cards, blue-600 primary CTA, slate borders
//   - Touch targets min 44px everywhere
//   - No emoji — inline SVG throughout children
//   - Single mental model: spot grid is the home; OrderScreen slides in on tap
//   - Takeaway mode: no grid — single "New order" CTA centred on screen
//   - fastOrderMode threaded from useRestaurant()

import { useState, useEffect } from 'react';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { useSpotMapData } from './useSpotMapData.js';
import { useParkedCarts } from './useParkedCarts.js';
import SpotGrid from './SpotGrid.jsx';
import OrderScreen from './OrderScreen.jsx';
import RunningOrderSheet from './RunningOrderSheet.jsx';
import SettleSheet from './SettleSheet.jsx';
import AddSpotModal from './AddSpotModal.jsx';
import ParkedTray from './ParkedTray.jsx';

// ── Takeaway empty state ─────────────────────────────────────────────────────
function TakeawayHome({ onNew }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-5 p-8">
      <div className="text-center">
        <div className="text-lg font-black text-gray-900">Takeaway mode</div>
        <div className="text-sm text-gray-500 mt-1">Each tap creates a new counter order</div>
      </div>
      <button
        onClick={onNew}
        className="bg-blue-600 text-white font-extrabold text-base px-10 py-4 rounded-2xl shadow-md hover:bg-blue-700 transition-colors cursor-pointer min-h-[56px]"
      >
        New order
      </button>
    </div>
  );
}

export default function SpotMapPage() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const restaurant = useRestaurant();

  // Thread from restaurant context
  const categoryColors = restaurant?.settings?.categoryColors || {};
  const discounts = restaurant?.settings?.discounts || [];
  const presetCharges = restaurant?.settings?.charges || [];
  const fastOrderMode = restaurant?.settings?.fastOrderMode || 'both';
  // fastKeys arrives as a plain object from the API (Mongoose Map serialised to JSON)
  const fastKeys = restaurant?.settings?.fastKeys || {};
  const upiId = restaurant?.paymentConfig?.upiId || null;
  const offers = restaurant?.offers || [];

  const { tables, menu, favorites, loading, refresh } = useSpotMapData(restaurantId);
  const { parked, park, resume, remove } = useParkedCarts(restaurantId);

  // Screen state
  const [ordering, setOrdering] = useState(null);      // table or counter target — shows OrderScreen
  const [sheet, setSheet] = useState(null);             // table — shows RunningOrderSheet
  const [sheetItems, setSheetItems] = useState(null);  // enriched items for RunningOrderSheet
  const [settling, setSettling] = useState(null);       // { table } — shows SettleSheet
  const [addSpotOpen, setAddSpotOpen] = useState(false);
  const [parkedOpen, setParkedOpen] = useState(false);
  const [resumedCart, setResumedCart] = useState(null); // cart to resume in OrderScreen

  // Counter target used in takeaway mode (no tableId)
  const takeawayTarget = { label: 'Counter / Takeaway' };

  // Fetch bill items whenever the RunningOrderSheet opens for an occupied spot
  useEffect(() => {
    if (!sheet?.tableId) { setSheetItems(null); return; }
    let cancelled = false;
    axios
      .get(`/restaurants/${restaurantId}/tables/${sheet.tableId}/bill`)
      .then(({ data }) => {
        if (cancelled) return;
        const items = (data?.orders ?? []).flatMap((o) =>
          (o.items ?? []).map((item) => ({
            name: item.name,
            quantity: item.quantity,
            price: item.price,
            lineTotal: item.quantity * item.price,
          }))
        );
        setSheetItems(items);
      })
      .catch(() => {
        // Silently fall back to total-only
        if (!cancelled) setSheetItems(null);
      });
    return () => { cancelled = true; };
  }, [sheet, restaurantId]);

  function tapSpot(t) {
    if (!t.status || t.status === 'free') {
      setOrdering(t);
    } else {
      setSheetItems(null);
      setSheet(t);
    }
  }

  function afterPunch() {
    setOrdering(null);
    setResumedCart(null);
    refresh();
  }

  function handleHold(cart) {
    park(cart);
    setOrdering(null);
    setResumedCart(null);
  }

  function handleResume(id) {
    const cart = resume(id);
    if (!cart) return;
    setResumedCart(cart);
    setOrdering(cart.target || takeawayTarget);
    setParkedOpen(false);
  }

  function handleDiscard(id) {
    remove(id);
  }

  function handleBill(table) {
    setSheet(null);
    setSettling({ table });
  }

  function handleSettled() {
    setSettling(null);
    refresh();
  }

  // ── Takeaway mode ────────────────────────────────────────────────────────
  if (fastOrderMode === 'takeaway') {
    if (ordering) {
      return (
        <div className="h-[calc(100vh-3.5rem)] flex flex-col">
          <OrderScreen
            restaurantId={restaurantId}
            target={takeawayTarget}
            menu={menu}
            favorites={favorites}
            categoryColors={categoryColors}
            fastOrderMode="takeaway"
            fastKeys={fastKeys}
            presetCharges={presetCharges}
            offers={offers}
            restaurant={restaurant}
            initialCart={resumedCart ?? []}
            onPunched={afterPunch}
            onBack={() => { setOrdering(null); setResumedCart(null); }}
            onHold={handleHold}
          />
        </div>
      );
    }
    return (
      <div className="h-[calc(100vh-3.5rem)] flex flex-col">
        <TakeawayHome onNew={() => setOrdering(takeawayTarget)} />
      </div>
    );
  }

  // ── OrderScreen (dine_in / both mode) ───────────────────────────────────
  if (ordering) {
    const target = ordering.tableId
      ? { tableId: ordering.tableId, label: `Spot ${ordering.tableNumber}` }
      : takeawayTarget;
    return (
      <div className="h-[calc(100vh-3.5rem)] flex flex-col">
        <OrderScreen
          restaurantId={restaurantId}
          target={target}
          menu={menu}
          favorites={favorites}
          categoryColors={categoryColors}
          fastOrderMode={fastOrderMode}
          fastKeys={fastKeys}
          presetCharges={presetCharges}
          offers={offers}
          restaurant={restaurant}
          initialCart={resumedCart ?? []}
          onPunched={afterPunch}
          onBack={() => { setOrdering(null); setResumedCart(null); }}
          onHold={handleHold}
        />
      </div>
    );
  }

  // ── Home: spot grid ──────────────────────────────────────────────────────
  return (
    <div className="h-[calc(100vh-3.5rem)] flex flex-col p-3">
      <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 rounded-xl p-3">
        {loading ? (
          <div className="text-sm text-gray-500">Loading...</div>
        ) : (
          <SpotGrid
            tables={tables}
            parkedCount={parked.length}
            onTapSpot={tapSpot}
            onAddSpot={() => setAddSpotOpen(true)}
            onOpenParked={() => setParkedOpen(true)}
          />
        )}
      </div>

      {/* RunningOrderSheet */}
      {sheet && (
        <RunningOrderSheet
          table={sheetItems !== null ? { ...sheet, items: sheetItems } : sheet}
          restaurantId={restaurantId}
          onAddItems={() => { setOrdering(sheet); setSheet(null); }}
          onBill={() => handleBill(sheet)}
          onClose={() => { setSheet(null); setSheetItems(null); refresh(); }}
        />
      )}

      {/* SettleSheet */}
      {settling && (
        <SettleSheet
          restaurantId={restaurantId}
          table={settling.table}
          bill={null}
          discounts={discounts}
          charges={presetCharges}
          upiId={upiId}
          onSettled={handleSettled}
          onClose={() => { setSettling(null); refresh(); }}
        />
      )}

      {/* AddSpotModal */}
      {addSpotOpen && (
        <AddSpotModal
          restaurantId={restaurantId}
          onClose={() => setAddSpotOpen(false)}
          onCreated={() => { setAddSpotOpen(false); refresh(); }}
        />
      )}

      {/* ParkedTray */}
      {parkedOpen && (
        <ParkedTray
          parked={parked}
          onResume={handleResume}
          onDiscard={handleDiscard}
          onClose={() => setParkedOpen(false)}
        />
      )}
    </div>
  );
}
