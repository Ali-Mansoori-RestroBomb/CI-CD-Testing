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

import { useState, useEffect, useRef, useLayoutEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { useSpotMapData, flattenBillOrders, elapsedLabel, isOverdue } from './useSpotMapData.js';
import { useSocket } from '../../../hooks/useSocket.js';
import { useParkedCarts } from './useParkedCarts.js';
import SpotGrid from './SpotGrid.jsx';
import OrderScreen from './OrderScreen.jsx';
import useSlingPosVoice from '../voice/useSlingPosVoice.js';
import { resolveWakeConfig } from '../voice/wakeConfig.js';
import { wakeEngineFor } from '../voice/wakeWord.js';
import { playEarcon } from '../voice/earcon.js';
import { numberFromSpeech } from '../voice/posVoiceLogic.js';
import { pendingOpenKey } from '../../../components/sling/GlobalVoiceMic.jsx';
import { speakText } from '../../../services/slingSpeaker.js';
import { hasPlanFeature } from '../../../config/plans.js';
import RunningOrderSheet from './RunningOrderSheet.jsx';
import SettleSheet from './SettleSheet.jsx';
import AddSpotModal from './AddSpotModal.jsx';
import ParkedTray from './ParkedTray.jsx';
import PendingApprovalBar from './PendingApprovalBar.jsx';

// Fill the viewport from the wrapper's own top down to the bottom edge.
// Robust to the AskSpotlight bar, plan banners, and page padding above this page
// (which a hardcoded `100vh - Nrem` can't account for). Measures once on mount and
// on window resize.
//
// NOTE: the effect MUST have a dependency array. A bare useLayoutEffect (no deps)
// re-ran `measure()` on every render, and when the measured top/height oscillated
// by a sub-pixel (rounding to a different integer each pass) `setH` changed every
// time → re-render → effect runs again → "Maximum update depth exceeded" (React
// #185), blanking the whole Fast POS screen. `measure` is a stable useCallback, so
// `[measure]` makes this run once on mount; the resize listener handles the rest.
function useFillHeight() {
  const nodeRef = useRef(null);
  const [h, setH] = useState(null);
  const measure = useCallback(() => {
    const node = nodeRef.current;
    if (!node) return;
    const top = node.getBoundingClientRect().top;
    const next = Math.max(280, Math.round(window.innerHeight - top));
    setH((prev) => (prev === next ? prev : next));
  }, []);
  useLayoutEffect(() => {
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);
  const ref = useCallback((node) => { nodeRef.current = node; }, []);
  return [ref, h];
}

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

export default function SpotMapPage({ fullscreen = false }) {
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

  const { tables, menu, favorites, offers, loading, refresh } = useSpotMapData(restaurantId);

  // Live availability: when any item is flipped available/unavailable (toggle, stock, aggregator),
  // re-fetch the menu so the Fast POS grid greys/ungreys it immediately — no stale, no hard-refresh.
  const socket = useSocket();
  useEffect(() => {
    if (!socket) return;
    const onAvail = () => refresh();
    socket.on('menu:availability_changed', onAvail);
    return () => { socket.off('menu:availability_changed', onAvail); };
  }, [socket, refresh]);

  // Offline outbox synced → re-fetch so the offline overlay is replaced by real orders.
  useEffect(() => {
    const onSynced = () => refresh();
    window.addEventListener('rb-offline-synced', onSynced);
    return () => window.removeEventListener('rb-offline-synced', onSynced);
  }, [refresh]);
  const { parked, park, resume, remove } = useParkedCarts(restaurantId);

  // Screen state
  const [ordering, setOrdering] = useState(null);      // table or counter target — shows OrderScreen
  const [sheet, setSheet] = useState(null);             // table — shows RunningOrderSheet
  const [sheetItems, setSheetItems] = useState(null);  // enriched items for RunningOrderSheet
  const [billRefetchKey, setBillRefetchKey] = useState(0); // increment to re-fetch bill in-place
  const [settling, setSettling] = useState(null);       // { table } — shows SettleSheet
  const [takeawayOrders, setTakeawayOrders] = useState([]); // unpaid counter/takeaway orders
  const [deliveryOrders, setDeliveryOrders] = useState([]); // active delivery orders
  const [riders, setRiders] = useState([]); // active riders (for spot-map assignment)
  const [assigningOrder, setAssigningOrder] = useState(null); // delivery order — rider-picker sheet
  const [settlingOrder, setSettlingOrder] = useState(null); // counter/delivery order — order-mode SettleSheet
  const [now, setNow] = useState(Date.now()); // ticks so the elapsed timers climb live
  const tableLimitMin = restaurant?.settings?.fastPos?.tableTimeLimitMinutes ?? 30;
  const prepBufferMin = restaurant?.settings?.fastPos?.prepBufferMinutes ?? 5;
  const [addSpotOpen, setAddSpotOpen] = useState(false);
  const [parkedOpen, setParkedOpen] = useState(false);
  const [resumedCart, setResumedCart] = useState(null); // cart to resume in OrderScreen

  // Highlight a spot from a notification deep-link (?highlight=<tableNumber>).
  // Consumed once when tables finish loading; param is removed from URL so a
  // manual refresh doesn't re-highlight.
  const [searchParams, setSearchParams] = useSearchParams();
  const [highlightTableNumber, setHighlightTableNumber] = useState(null);

  useEffect(() => {
    const tn = searchParams.get('highlight');
    if (!tn || loading) return;
    setHighlightTableNumber(tn);
    // Remove from URL (replace so the back button doesn't re-highlight)
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('highlight');
      return next;
    }, { replace: true });
    // Transient: clear the highlight after 4 s
    const timer = setTimeout(() => setHighlightTableNumber(null), 4000);
    return () => clearTimeout(timer);
  }, [searchParams, loading, setSearchParams]);

  // Fill the viewport (handles the AI bar / banners / page padding above this page)
  const [fillRef, fillH] = useFillHeight();

  // Lock body scroll while this full-screen POS is mounted. The dashboard shell is
  // min-h-screen and sits below the AI bar, so the body is taller than the viewport;
  // without this you can scroll the fitted content up and reveal blank space beneath.
  // The spot grid + order screen keep their own internal scroll.
  useEffect(() => {
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, []);

  // Counter target used in takeaway mode (no tableId)
  const takeawayTarget = { label: 'Counter / Takeaway' };

  // Unpaid takeaway/counter orders — surfaced on the spot map so they can be settled here
  // instead of on the Orders page. Polled so newly-punched takeaways appear.
  const fetchTakeaway = useCallback(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/orders`, {
      params: { scope: 'counter', paymentStatus: 'unpaid', status: 'received,preparing,ready,served', limit: 50 },
    })
      .then(({ data }) => setTakeawayOrders(Array.isArray(data) ? data : (data.orders || [])))
      .catch(() => {});
  }, [restaurantId]);

  // Active delivery orders — surfaced on the spot map so they're visible here (not just
  // the Orders page). Rider assignment still happens on the Orders page.
  const fetchDelivery = useCallback(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/orders`, {
      params: { scope: 'delivery', status: 'received,preparing,ready,out_for_delivery', limit: 50 },
    })
      .then(({ data }) => setDeliveryOrders(Array.isArray(data) ? data : (data.orders || [])))
      .catch(() => {});
  }, [restaurantId]);

  // Active riders — for assigning a delivery directly from the spot map.
  const fetchRiders = useCallback(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/riders`, { params: { active: true } })
      .then(({ data }) => setRiders(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [restaurantId]);

  const assignRiderToOrder = (orderId, riderId) => {
    if (!riderId) return;
    axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => { setAssigningOrder(null); fetchDelivery(); })
      .catch((err) => window.alert(err.response?.data?.error || 'Failed to assign rider'));
  };

  useEffect(() => {
    fetchTakeaway();
    fetchDelivery();
    fetchRiders();
    const id = setInterval(() => { fetchTakeaway(); fetchDelivery(); }, 8000);
    return () => clearInterval(id);
  }, [fetchTakeaway, fetchDelivery, fetchRiders]);

  // Live counter/delivery order updates — refresh the takeaway + delivery trays on
  // new/updated orders instead of waiting for the 8s poll.
  useEffect(() => {
    if (!socket) return;
    const onOrder = () => { fetchTakeaway(); fetchDelivery(); };
    socket.on('order:new', onOrder);
    socket.on('order:updated', onOrder);
    return () => { socket.off('order:new', onOrder); socket.off('order:updated', onOrder); };
  }, [socket, fetchTakeaway, fetchDelivery]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const settleTakeaway = (orderId, payment) =>
    axios.post(`/restaurants/${restaurantId}/orders/${orderId}/settle`, payment)
      .then(() => { setSettlingOrder(null); fetchTakeaway(); fetchDelivery(); refresh(); })
      .catch((err) => window.alert(err.response?.data?.error || 'Settle failed'));

  // Fetch bill items whenever the RunningOrderSheet opens for an occupied spot
  useEffect(() => {
    if (!sheet?.tableId) { setSheetItems(null); return; }
    let cancelled = false;
    axios
      .get(`/restaurants/${restaurantId}/tables/${sheet.tableId}/bill`)
      .then(({ data }) => {
        if (cancelled) return;
        // Merge identical rounds so a repeated item shows as one line (qty summed).
        setSheetItems(flattenBillOrders(data?.orders));
      })
      .catch(() => {
        // Silently fall back to total-only
        if (!cancelled) setSheetItems(null);
      });
    return () => { cancelled = true; };
  }, [sheet, restaurantId, billRefetchKey]);

  function tapSpot(t) {
    if (!t.status || t.status === 'free') {
      setOrdering(t);
    } else {
      setSheetItems(null);
      setSheet(t);
    }
  }

  /* ── Sling voice on the GRID: "chotu table 4 ka order le" ─────────────── */
  const posVoiceEnabled = hasPlanFeature(restaurant, 'posVoice');
  // Sticky voice session: once ON it stays on — across grid ⇄ OrderScreen handoffs
  // AND page reloads (persisted per store) — until the operator turns it OFF.
  const [voiceSticky, setVoiceSticky] = useState(() => {
    try { return localStorage.getItem(`sling_voice_on:${restaurantId}`) === '1'; } catch { return false; }
  });
  const setVoicePersist = (on) => {
    setVoiceSticky(on);
    try { localStorage.setItem(`sling_voice_on:${restaurantId}`, on ? '1' : '0'); } catch { /* ignore */ }
  };
  // Compound "table 4 pe do cappuccino" — the order half rides into the OrderScreen.
  const [voiceThen, setVoiceThen] = useState(null);
  const gridVoiceRef = useRef({});
  gridVoiceRef.current = { tables, tapSpot, handleBill };

  const gridSpeak = useCallback((text) => {
    speakText(restaurantId, text); // shared mouth — queues behind other Sling lines
  }, [restaurantId]);

  const openTableByVoice = useCallback((tableNo, then) => {
    const g = gridVoiceRef.current;
    const t = (g.tables || []).find((x) => String(x.tableNumber) === String(tableNo));
    if (!t) { gridSpeak(`Table ${tableNo} nahi mila`); return; }
    playEarcon();
    if (then) setVoiceThen(then); // "table 4 pe do cappuccino" — OrderScreen runs the order part
    g.tapSpot(t);
    if (!t.status || t.status === 'free') {
      // Compound gets its own add-ack from the OrderScreen — don't ask twice.
      gridSpeak(then ? `Table ${tableNo} khol diya` : `Table ${tableNo} khol diya — kya order hai?`);
    } else {
      gridSpeak(`Table ${tableNo} ka bill khola`);
    }
  }, [gridSpeak]);

  // "settle table 4" on the grid → jump straight to that table's SettleSheet.
  const settleTableByVoice = useCallback((tableNo) => {
    const g = gridVoiceRef.current;
    if (tableNo == null) { gridSpeak('Kaunsa table? Table number boliye'); return; }
    const t = (g.tables || []).find((x) => String(x.tableNumber) === String(tableNo));
    if (!t) { gridSpeak(`Table ${tableNo} nahi mila`); return; }
    if (!t.status || t.status === 'free') { gridSpeak(`Table ${tableNo} khaali hai`); return; }
    playEarcon();
    g.handleBill(t); // opens the SettleSheet (session mode) for this table
    gridSpeak(`Table ${tableNo} ka bill — settle karo`);
  }, [gridSpeak]);

  const handleGridVoice = useCallback(({ action, transcript }) => {
    if (!action) return;
    if (action.action === 'wake_only') {
      playEarcon(880, 120);
      gridSpeak('Haan boliye — table number ya order');
      return;
    }
    if (action.action === 'open_table') {
      openTableByVoice(action.table, action.then || null);
      return;
    }
    // "settle table N" / "table N ka bill" → open that table's settle sheet.
    if (action.action === 'confirm_settle') {
      settleTableByVoice(action.table);
      return;
    }
    if (action.action === 'open_counter') { gridSpeak('Counter ke liye tile tap karo'); return; }
    if (['add_line', 'add_multi', 'punch', 'remove_line', 'hold_order', 'set_mode', 'set_customer', 'apply_offer', 'cancel_order', 'add_note', 'set_qty'].includes(action.action)) {
      gridSpeak('Pehle table kholo — boliye: table number');
      return;
    }
    // A bare "Chaar." on the grid (usually a retry after a miss) = table number.
    const n = numberFromSpeech(transcript);
    if (n != null) openTableByVoice(n, null);
  }, [gridSpeak, openTableByVoice, settleTableByVoice]);

  // Handoff from the global header mic: "table 4 ka order le" said on another page
  // stashed a target + navigated here. Drain it once the grid's tables are loaded.
  const pendingDrainedRef = useRef(false);
  useEffect(() => {
    if (pendingDrainedRef.current || ordering || !(tables || []).length) return;
    let stash;
    try { stash = localStorage.getItem(pendingOpenKey(restaurantId)); } catch { stash = null; }
    if (!stash) return;
    pendingDrainedRef.current = true;
    try { localStorage.removeItem(pendingOpenKey(restaurantId)); } catch { /* ignore */ }
    try {
      const { table, then, ts } = JSON.parse(stash);
      if (Date.now() - (ts || 0) > 30000) return; // stale — ignore
      openTableByVoice(table, then || null);
    } catch { /* ignore */ }
  }, [tables, ordering, restaurantId, openTableByVoice]);

  const {
    voiceOn: gridVoiceOn, muted: gridVoiceMuted, awake: gridAwake, lastHeard: gridLastHeard,
    toggleMute: toggleGridVoice, start: startGridVoice, stop: stopGridVoice,
  } = useSlingPosVoice({
    restaurantId,
    enabled: !!posVoiceEnabled && !ordering,
    onAction: handleGridVoice,
    autoStart: voiceSticky, // auto-resume when coming back from an OrderScreen handoff
    createWakeEngine: wakeEngineFor(resolveWakeConfig(restaurant, import.meta.env)),
  });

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

  async function handleDeleteSpot(table) {
    const label = table.tableNumber != null ? `Spot ${table.tableNumber}` : 'this spot';
    if (!window.confirm(`Delete ${label}? This can't be undone.`)) return;
    try {
      await axios.delete(`/restaurants/${restaurantId}/tables/${table.tableId}`);
      refresh();
    } catch (e) {
      alert(e?.response?.data?.error || 'Failed to delete spot');
    }
  }

  // ── Takeaway mode ────────────────────────────────────────────────────────
  // Shared across the spot-grid home and the takeaway-only home.
  const takeawayTilesGrid = (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
      {takeawayOrders.map((o) => {
        const startedAt = o.createdAt ? new Date(o.createdAt).getTime() : null;
        const overdue = startedAt ? isOverdue(startedAt, now, o.prepMinutes, tableLimitMin, prepBufferMin) : false;
        return (
          <button
            key={o._id}
            onClick={() => setSettlingOrder(o)}
            aria-label={`Settle takeaway ${o.tokenNumber ? `token ${o.tokenNumber}` : o.orderNumber}`}
            className={`relative flex flex-col items-start rounded-xl border bg-amber-50 p-3 text-left transition-colors hover:bg-amber-100 ${
              overdue ? 'snake-border border-red-400' : 'border-amber-300'
            }`}
          >
            {startedAt && (
              <span
                className={`pointer-events-none absolute bottom-1 right-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none shadow-sm ${
                  overdue ? 'bg-red-600 text-white' : 'bg-white/90 text-gray-500 border border-gray-200'
                }`}
              >
                {elapsedLabel(startedAt, now)}
              </span>
            )}
            <span className="text-sm font-black text-amber-800">{o.tokenNumber ? `#${o.tokenNumber}` : o.orderNumber}</span>
            <span className="w-full truncate text-xs text-slate-600">{o.customerName || 'Walk-in'}</span>
            <span className="mt-1 text-sm font-bold text-slate-800">₹{Number(o.total ?? 0).toFixed(0)}</span>
          </button>
        );
      })}
    </div>
  );
  // ── Delivery orders ──────────────────────────────────────────────────────
  // Mirrors the takeaway tray (blue palette). Tapping opens the same order-mode
  // SettleSheet; rider assignment stays on the Orders page.
  const deliveryTilesGrid = (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
      {deliveryOrders.map((o) => {
        const startedAt = o.createdAt ? new Date(o.createdAt).getTime() : null;
        const overdue = startedAt ? isOverdue(startedAt, now, o.prepMinutes, tableLimitMin, prepBufferMin) : false;
        const riderName = o.delivery?.riderName;
        return (
          <div
            key={o._id}
            role="button"
            tabIndex={0}
            onClick={() => setSettlingOrder(o)}
            aria-label={`Delivery order ${o.tokenNumber ? `token ${o.tokenNumber}` : o.orderNumber} — tap to settle`}
            className={`relative flex cursor-pointer flex-col items-start rounded-xl border bg-blue-50 p-3 text-left transition-colors hover:bg-blue-100 ${
              overdue ? 'snake-border border-red-400' : 'border-blue-300'
            }`}
          >
            {startedAt && (
              <span
                className={`pointer-events-none absolute bottom-1 right-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none shadow-sm ${
                  overdue ? 'bg-red-600 text-white' : 'bg-white/90 text-gray-500 border border-gray-200'
                }`}
              >
                {elapsedLabel(startedAt, now)}
              </span>
            )}
            <span className="text-sm font-black text-blue-800">{o.tokenNumber ? `#${o.tokenNumber}` : o.orderNumber}</span>
            <span className="w-full truncate text-xs text-slate-600">{o.customerName || o.delivery?.phone || 'Delivery'}</span>
            {o.delivery?.address && <span className="w-full truncate text-[11px] text-slate-400">{o.delivery.address}</span>}
            <span className="mt-1 text-sm font-bold text-slate-800">₹{Number(o.total ?? 0).toFixed(0)}</span>
            {riderName ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setAssigningOrder(o); }}
                className="mt-1 rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white hover:bg-blue-700"
                title="Reassign rider"
              >
                {riderName}
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setAssigningOrder(o); }}
                className="mt-1 rounded-md border border-blue-400 bg-white px-2 py-0.5 text-[11px] font-bold text-blue-700 hover:bg-blue-50"
              >
                Assign rider
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  const takeawaySettleSheet = settlingOrder ? (
    <SettleSheet
      mode="order"
      restaurantId={restaurantId}
      table={{ tableId: null, tableNumber: settlingOrder.tokenNumber ? `Token #${settlingOrder.tokenNumber}` : settlingOrder.orderNumber }}
      lineItems={(settlingOrder.items || []).map((it) => ({ name: it.name, quantity: it.quantity, price: it.price }))}
      total={settlingOrder.total}
      orderDiscountApplied={settlingOrder.discountAmount || 0}
      discounts={discounts}
      charges={presetCharges}
      upiId={upiId}
      primaryLabel="Pay & print bill"
      customerPhone={settlingOrder.customerPhone || undefined}
      ebillEnabled={restaurant?.settings?.whatsapp?.ebillEnabled ?? false}
      offers={offers}
      onConfirm={(payment, manualDiscount, offerPayload) => {
        const extra = offerPayload?.offerId
          ? { offerId: offerPayload.offerId, ...(offerPayload.offerCode ? { offerCode: offerPayload.offerCode } : {}) }
          : manualDiscount ? { manualDiscount } : {};
        settleTakeaway(settlingOrder._id, { ...payment, ...extra });
      }}
      onClose={() => setSettlingOrder(null)}
    />
  ) : null;

  // Rider picker — assign a delivery directly from the spot map.
  const riderPickerModal = assigningOrder ? (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={() => setAssigningOrder(null)}>
      <div className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-1 flex items-center justify-between">
          <h3 className="text-[16px] font-black text-slate-900">Assign rider</h3>
          <button type="button" onClick={() => setAssigningOrder(null)} aria-label="Close" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
            <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        </div>
        <p className="mb-3 text-xs text-slate-500">
          {assigningOrder.tokenNumber ? `#${assigningOrder.tokenNumber}` : assigningOrder.orderNumber}
          {assigningOrder.delivery?.address ? ` · ${assigningOrder.delivery.address}` : ''}
        </p>
        {riders.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-center text-sm text-slate-500">
            No active riders. Add one on the Riders page.
          </p>
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-y-auto">
            {riders.map((r) => {
              const current = String(assigningOrder.delivery?.riderId || '') === String(r._id);
              return (
                <button
                  key={r._id}
                  type="button"
                  onClick={() => assignRiderToOrder(assigningOrder._id, r._id)}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors ${
                    current ? 'border-blue-500 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span>
                    <span className="block text-sm font-bold text-slate-900">{r.name}</span>
                    <span className="block text-xs text-slate-500 tabular-nums">{r.phone}</span>
                  </span>
                  {current && <span className="text-[11px] font-bold text-blue-600">Current</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  ) : null;

  if (fastOrderMode === 'takeaway') {
    if (ordering) {
      return (
        <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
          <OrderScreen
            fullscreen={fullscreen}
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
            voiceAutoStart={voiceSticky}
            voiceInitialAction={voiceThen}
            onVoiceInitialDone={() => setVoiceThen(null)}
          />
        </div>
      );
    }
    return (
      <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
        {takeawayOrders.length === 0 ? (
          <TakeawayHome onNew={() => setOrdering(takeawayTarget)} />
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="shrink-0 p-3">
              <button
                onClick={() => setOrdering(takeawayTarget)}
                className="min-h-[52px] w-full rounded-2xl bg-blue-600 px-6 py-3.5 text-base font-extrabold text-white shadow-md transition-colors hover:bg-blue-700"
              >
                + New takeaway order
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto rounded-xl bg-slate-50 p-3">
              <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Takeaway · {takeawayOrders.length}</p>
              {takeawayTilesGrid}
              {deliveryOrders.length > 0 && (
                <div className="mt-3">
                  <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-blue-600">Delivery · {deliveryOrders.length}</p>
                  {deliveryTilesGrid}
                </div>
              )}
            </div>
          </div>
        )}
        {takeawaySettleSheet}
        {riderPickerModal}
      </div>
    );
  }

  // ── OrderScreen (dine_in / both mode) ───────────────────────────────────
  if (ordering) {
    const target = ordering.tableId
      ? { tableId: ordering.tableId, label: `Spot ${ordering.tableNumber}`, isAc: ordering.isAc }
      : takeawayTarget;
    return (
      <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
        <OrderScreen
          fullscreen={fullscreen}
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
          voiceAutoStart={voiceSticky}
          voiceInitialAction={voiceThen}
          onVoiceInitialDone={() => setVoiceThen(null)}
          onHold={handleHold}
        />
      </div>
    );
  }

  // ── Home: spot grid ──────────────────────────────────────────────────────
  return (
    <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col p-3">
      {/* Pending-approval notification bar — renders nothing when empty */}
      <PendingApprovalBar restaurantId={restaurantId} onChange={refresh} />

      {/* Full-screen entry — hidden when already in the chrome-free /pos route */}
      {!fullscreen && (
        <div className="flex justify-end pb-1.5">
          <button
            onClick={() => { window.location.href = '/pos'; }}
            aria-label="Full screen"
            className="flex items-center gap-1.5 min-h-[44px] rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition-colors cursor-pointer"
          >
            {/* Expand / maximise icon (inline SVG, no emoji) */}
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M8 3H5a2 2 0 0 0-2 2v3" />
              <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
              <path d="M3 16v3a2 2 0 0 0 2 2h3" />
              <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
            </svg>
            Full screen
          </button>
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto bg-slate-50 rounded-xl p-3">
        {takeawayOrders.length > 0 && (
          <div className="mb-3">
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Takeaway · {takeawayOrders.length}</p>
            {takeawayTilesGrid}
          </div>
        )}
        {deliveryOrders.length > 0 && (
          <div className="mb-3">
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-blue-600">Delivery · {deliveryOrders.length}</p>
            {deliveryTilesGrid}
          </div>
        )}
        {loading ? (
          <div className="text-sm text-gray-500">Loading...</div>
        ) : (
          <>
          {posVoiceEnabled && (
            <button
              type="button"
              onClick={() => {
                if (!gridVoiceOn) { setVoicePersist(true); startGridVoice(); }
                else { setVoicePersist(false); stopGridVoice(); } // real OFF — mic destroyed
              }}
              aria-label={gridVoiceOn ? 'Turn voice off' : 'Turn voice on'}
              aria-pressed={gridVoiceOn && !gridVoiceMuted}
              title={gridLastHeard || 'Sling voice — boliye: table number'}
              className={`fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-full border px-4 py-3 shadow-lg transition-colors ${gridVoiceOn && !gridVoiceMuted
                ? (gridAwake ? 'bg-green-100 border-green-400 text-green-700 animate-pulse' : 'bg-green-50 border-green-300 text-green-700')
                : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'}`}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5" aria-hidden="true">
                <path d="M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z" />
                <path d="M19 10v1a7 7 0 0 1-14 0v-1M12 19v3" />
              </svg>
              <span className="text-sm font-semibold max-w-[10rem] truncate">{gridVoiceOn && !gridVoiceMuted ? (gridAwake ? (gridLastHeard || 'Bolo…') : '"Chotu" bolo') : 'Voice'}</span>
            </button>
          )}
          <SpotGrid
            fullscreen={fullscreen}
            tables={tables}
            parkedCount={parked.length}
            onTapSpot={tapSpot}
            onAddSpot={() => setAddSpotOpen(true)}
            onOpenParked={() => setParkedOpen(true)}
            onDeleteSpot={handleDeleteSpot}
            highlightTableNumber={highlightTableNumber}
            now={now}
            limitMin={tableLimitMin}
            bufferMin={prepBufferMin}
          />
          </>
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
          onItemsChanged={() => setBillRefetchKey((k) => k + 1)}
          freeTables={tables.filter((t) => (!t.status || t.status === 'free') && String(t.tableId) !== String(sheet.tableId))}
          onTransferred={() => refresh()}
        />
      )}

      {/* SettleSheet */}
      {settling && (
        <SettleSheet
          restaurantId={restaurantId}
          /* Offline spot: synthesize the bill from the queued items so the sheet shows a
             total + can settle (the server /bill fetch fails offline). */
          bill={settling.table.offlinePending ? {
            grandTotal: settling.table.runningTotal || settling.table.total || 0,
            billBreakdown: { rawSubtotal: settling.table.runningTotal || settling.table.total || 0 },
            orders: [{ items: settling.table.items || [] }],
            customerName: settling.table.customerName,
            customerPhone: settling.table.customerPhone,
          } : null}
          table={settling.table}
          discounts={discounts}
          charges={presetCharges}
          upiId={upiId}
          offers={offers}
          ebillEnabled={restaurant?.settings?.whatsapp?.ebillEnabled ?? false}
          onSettled={handleSettled}
          onClose={() => { setSettling(null); refresh(); }}
        />
      )}

      {/* SettleSheet — takeaway/counter order (order mode) */}
      {takeawaySettleSheet}

      {/* Rider picker — assign a delivery from the spot map */}
      {riderPickerModal}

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
