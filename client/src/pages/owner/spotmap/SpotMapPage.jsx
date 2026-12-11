// client/src/pages/owner/spotmap/SpotMapPage.jsx
// E7 restructure: single-screen home — spot grid + Add spot + Parked.
// No Spot/Counter toggle. No TAKEAWAY/TOKENS lane.
//
// ui-ux-pro-max guidance:
//   - Flat design: white cards, blue-600 primary CTA, slate borders
//   - Touch targets min 44px everywhere
//   - No emoji — inline SVG throughout children
//   - Single mental model: spot grid is the home; OrderScreen slides in on tap
//   - Flash POS (fastOrderMode 'takeaway'): no grid — FlashHome's two token lanes
//   - fastOrderMode threaded from useRestaurant()

import { useState, useEffect, useRef, useLayoutEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { useUiStore } from '../../../store/uiStore.js';
import { useRestaurant } from '../../../context/RestaurantContext.jsx';
import { useSpotMapData, flattenBillOrders, elapsedLabel, isOverdue, intakeChannel, SPOT_FILTERS, spotCounts, filterSpots } from './useSpotMapData.js';
import { useSocket } from '../../../hooks/useSocket.js';
import useTrailingThrottle from '../../../hooks/useTrailingThrottle.js';
import usePullToRefresh from '../../../hooks/usePullToRefresh.js';
import PullIndicator from '../../../components/ui/PullIndicator.jsx';
import { useParkedCarts } from './useParkedCarts.js';
import SpotGrid from './SpotGrid.jsx';
import FlashHome from './FlashHome.jsx';
import TokenTabSheet from './TokenTabSheet.jsx';
import PaidTokenSheet from './PaidTokenSheet.jsx';
import { splitFlashLanes } from './flashLanes.js';
import { businessToday } from '../../../utils/businessDay.js';
import LuckyBillCounter from '../../../components/LuckyBillCounter.jsx';
import OrderScreen from './OrderScreen.jsx';
import useSlingPosVoice from '../voice/useSlingPosVoice.js';
import { ASK_ELSEWHERE } from '../voice/askElsewhere.js';
import { voiceAgentOn } from '../voice/voiceGate.js';
import { serverDraftOn, postTurn } from '../voice/serverDraft.js';
import { resolveWakeConfig } from '../voice/wakeConfig.js';
import { wakeEngineFor } from '../voice/wakeWord.js';
import { playEarcon } from '../voice/earcon.js';
import { numberFromSpeech } from '../voice/posVoiceLogic.js';
import { pendingOpenKey } from '../../../components/sling/GlobalVoiceMic.jsx';
import { speakText } from '../../../services/slingSpeaker.js';
import SuperFlashScreen from './SuperFlashScreen.jsx';
import RunningOrderSheet from './RunningOrderSheet.jsx';
import SettleSheet from './SettleSheet.jsx';
import AddSpotModal from './AddSpotModal.jsx';
import ParkedTray from './ParkedTray.jsx';
import MoveToTableModal from '../../../components/owner/MoveToTableModal.jsx';
import PendingApprovalBar from './PendingApprovalBar.jsx';
import { usePunchAck, punchAckOn } from './punchAck.jsx';
import AudioUnlockBanner from '../../../components/aggregator/AudioUnlockBanner.jsx';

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

export default function SpotMapPage({ fullscreen = false, onFlowChange, onHeaderAvatarChange }) {
  const user = useAuthStore((s) => s.user);
  // Mirrors requireOwnerOrManager on POST /tables — see SpotGrid (#20).
  const canAddSpot = ['owner', 'manager'].includes(user?.role);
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

  const { tables, menu, favorites, offers, loading, refresh, refreshTables } = useSpotMapData(restaurantId);

  // Pull-to-refresh: this page hides the body scrollbar (see the fullscreen effect
  // below), so the gesture must scope to the grid container itself, not the page.
  const spotScrollRef = useRef(null);
  const pull = usePullToRefresh(refresh, { scrollRef: spotScrollRef });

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
  const [movingOrder, setMovingOrder] = useState(null); // #9 takeaway -> free table, straight from the grid
  const [tokenTab, setTokenTab] = useState(null); // Flash POS: open token — TokenTabSheet
  const [paidToken, setPaidToken] = useState(null); // Flash POS: paid, uncollected — PaidTokenSheet
  const [now, setNow] = useState(Date.now()); // ticks so the elapsed timers climb live
  const [spotFilter, setSpotFilter] = useState('all'); // spot-grid status filter (all|free|running|bill)
  const [editMode, setEditMode] = useState(false); // mobile: reveal per-tile delete (desktop keeps always-on X)
  const tableLimitMin = restaurant?.settings?.fastPos?.tableTimeLimitMinutes ?? 30;
  const prepBufferMin = restaurant?.settings?.fastPos?.prepBufferMinutes ?? 5;
  const [addSpotOpen, setAddSpotOpen] = useState(false);
  const [parkedOpen, setParkedOpen] = useState(false);

  // Super Flash POS IS the takeaway screen (no token-lane home to land on
  // first — see the render branch below), so it's never reached by setting
  // `ordering` the way every other flow here is. Its own fixed-bottom Pay bar
  // would otherwise sit under (or fight with) the global mobile tab bar the
  // same way every other full-screen POS flow's bottom bar does.
  const superFlashActive = fastOrderMode === 'takeaway' && (restaurant?.settings?.fastPos?.punchScreen || 'standard') === 'super';
  // "Order punched" + token + beep on Flash and Super Flash (flags.flashTilesPunchAck).
  const { popup: punchPopup, notify: notifyPunch } = usePunchAck(punchAckOn(restaurant));
  // Whether SuperFlashScreen's OWN settle sheet (not just the screen itself)
  // is open — reported up via onSettleOpenChange. Unlike `superFlashActive`,
  // which is permanently true the entire time this mode is active (there is
  // no separate "browsing" vs "ordering" step to distinguish), this is only
  // true during actual checkout — see checkoutSheetOpen below.
  const [superFlashSettling, setSuperFlashSettling] = useState(false);

  // Tell the /pos shell whether a flow (order screen / running sheet / settle) is
  // open — it hides the floating tab bar so tabs can't be switched mid-flow and
  // the bar never floats over a modal. Also drives the mobile OwnerLayout's own
  // bottom nav outside fullscreen (below), where Super Flash POS's cart bar
  // competes with it the whole time the screen is active, not just at
  // checkout — so THAT usage keeps the broad `superFlashActive`.
  const flowActive = Boolean(ordering || sheet || settling || settlingOrder || parkedOpen || tokenTab || paidToken || superFlashActive);
  // Narrower signal for the /pos shell's floating tab bar specifically: Super
  // Flash POS IS its own landing screen (no separate grid step before it, the
  // way OrderScreen has), so treating `superFlashActive` as "a flow is open"
  // meant the tab bar could never show there at all. Swapping in
  // `superFlashSettling` lets it show while merely browsing/building a cart,
  // and hide only once the settle sheet actually covers the screen — matching
  // how the spot-grid home screen already behaves for its own sheets.
  const checkoutSheetOpen = Boolean(ordering || sheet || settling || settlingOrder || parkedOpen || tokenTab || paidToken || superFlashSettling);
  useEffect(() => { onFlowChange?.(checkoutSheetOpen); }, [checkoutSheetOpen, onFlowChange]);
  // Precisely "SuperFlashScreen or OrderScreen is mounted" (narrower than
  // flowActive, which also covers sheets open over the spot-grid home) — those
  // two screens render their own inline "Signed in as" avatar in their header,
  // so /pos's floating one should stand down only while one of them owns the
  // screen, not for every sheet/modal.
  const hasOwnHeaderAvatar = Boolean(ordering) || superFlashActive;
  useEffect(() => { onHeaderAvatarChange?.(hasOwnHeaderAvatar); }, [hasOwnHeaderAvatar, onHeaderAvatarChange]);
  // A full-screen POS flow (OrderScreen/SettleSheet/running sheet) owns the bottom with
  // its own cart/settle bar — hide the global mobile tab bar so the two don't overlap.
  const setBottomNavHidden = useUiStore((s) => s.setBottomNavHidden);
  useEffect(() => {
    setBottomNavHidden(flowActive);
    return () => setBottomNavHidden(false);
  }, [flowActive, setBottomNavHidden]);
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

  // Live counter/takeaway orders — surfaced on the spot map so they can be settled here
  // instead of on the Orders page. Polled so newly-punched takeaways appear.
  //
  // NOTE: paid orders are fetched too, so Flash POS can split one poll into its two
  // lanes (open tabs / paid-waiting). Table mode still shows unpaid only — it filters
  // client-side via splitFlashLanes below.
  const fetchTakeaway = useCallback(() => {
    if (!restaurantId) return;
    // Scoped to TODAY's business day. Without this the query is open-ended: any
    // counter order never marked `served` stays live for ever, so the lanes filled
    // with tokens days old ("PAID · WAITING" showing a 180-hour-old token).
    // businessToday is tz + businessDayStart aware, so a late-night outlet does not
    // lose its tokens at midnight.
    const today = businessToday(restaurant);
    axios.get(`/restaurants/${restaurantId}/orders`, {
      params: {
        scope: 'counter',
        status: 'received,preparing,ready,served',
        startDate: today,
        endDate: today,
        limit: 50,
      },
    })
      .then(({ data }) => setTakeawayOrders(Array.isArray(data) ? data : (data.orders || [])))
      .catch(() => {});
    // `today` is computed per call, not per render, so a POS left open across the
    // business-day boundary rolls over on its next poll. The deps only need the
    // inputs businessToday reads, so a late settings load can't leave a stale closure.
  }, [restaurantId, restaurant?.settings?.timezone, restaurant?.settings?.businessDayStart, restaurant?.settings?.operatingHours]);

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
    if (!restaurantId || !restaurant?.settings?.deliveryEnabled) return;
    axios.get(`/restaurants/${restaurantId}/riders`, { params: { active: true } })
      .then(({ data }) => setRiders(Array.isArray(data) ? data : []))
      .catch(() => {});
  }, [restaurantId, restaurant?.settings?.deliveryEnabled]);

  const assignRiderToOrder = (orderId, riderId) => {
    if (!riderId) return;
    axios.patch(`/restaurants/${restaurantId}/orders/${orderId}/assign-rider`, { riderId })
      .then(() => { setAssigningOrder(null); fetchDelivery(); })
      .catch((err) => window.alert(err.response?.data?.error || 'Failed to assign rider'));
  };

  // Naming a rider no longer sends the food out — this does. `early` covers the
  // case where staff hand the bag over before the kitchen has marked it ready.
  const dispatchDelivery = (orderId, early) => {
    if (early && !window.confirm("The kitchen hasn't marked this ready. Send it out anyway?")) return;
    axios.post(`/restaurants/${restaurantId}/orders/${orderId}/dispatch`, early ? { force: true } : {})
      .then(() => fetchDelivery())
      .catch((err) => window.alert(err.response?.data?.error || 'Failed to send out'));
  };

  // Grid only. This fires on every order event and every 15s; pulling the
  // whole menu with it is what put the punch behind a queue of large GETs.
  // Trailing, not leading: the last event of a burst must still refresh.
  const refreshGridThrottled = useTrailingThrottle(refreshTables, 2000);

  // Both lanes on every order event used to fire two /orders GETs per event on
  // every open Spot Map (pairs every ~2s at a busy store, 2026-09-19 logs).
  // One throttle per lane, so a burst of counter events can't hold back a
  // delivery refresh (and vice versa).
  const refreshTakeawayThrottled = useTrailingThrottle(fetchTakeaway, 2000);
  const refreshDeliveryThrottled = useTrailingThrottle(fetchDelivery, 2000);

  useEffect(() => {
    fetchTakeaway();
    fetchDelivery();
    fetchRiders();
    // Fallback only — socket order events drive the lanes (throttled above). This
    // was 8s and ran even with a live socket, doubling every store's /orders load.
    const id = setInterval(() => { fetchTakeaway(); fetchDelivery(); }, 30000);
    return () => clearInterval(id);
  }, [fetchTakeaway, fetchDelivery, fetchRiders]);

  // Live order updates — refresh the takeaway + delivery trays AND the dine-in
  // spot grid on new/updated orders. Without the dine-in refresh, a punch from
  // ANOTHER device (manager's phone) never appeared on this screen until some
  // local action refetched — the two-device Kebabji bug. Throttled so an order
  // burst doesn't stampede the 4 refresh endpoints.
  useEffect(() => {
    if (!socket) return;
    // The lanes are scope=counter and scope=delivery, which the server maps 1:1 to
    // orderType — so a dine-in event can't change either. At a dine-in store it
    // still made every open Spot Map fetch both (Jalaram, 2026-09-19: /orders
    // pairs ~1s apart, API at 108% CPU). Partial payloads with no orderType
    // (some status emits) keep refreshing both.
    const onOrder = (payload) => {
      const type = payload?.orderType;
      if (type !== 'dine_in' && type !== 'delivery') refreshTakeawayThrottled();
      if (type !== 'dine_in' && type !== 'counter') refreshDeliveryThrottled();
      refreshGridThrottled();
    };
    // table:updated (table assignment, settle, transfer/merge) and bill:requested
    // (customer PWA "request bill") already exist on the server — nothing here
    // ever listened for them, so a settle or a bill request only reached this
    // screen via the 15s fallback poll below. Grid-only refresh: neither event
    // implies the takeaway/delivery trays changed.
    const onGridEvent = () => refreshGridThrottled();
    socket.on('order:new', onOrder);
    socket.on('order:updated', onOrder);
    socket.on('table:updated', onGridEvent);
    socket.on('bill:requested', onGridEvent);
    return () => {
      socket.off('order:new', onOrder);
      socket.off('order:updated', onOrder);
      socket.off('table:updated', onGridEvent);
      socket.off('bill:requested', onGridEvent);
    };
  }, [socket, refreshTakeawayThrottled, refreshDeliveryThrottled, refreshGridThrottled]);

  // Polling fallback for the dine-in grid: if the socket silently dies (laptop
  // tab open for days), the map must not freeze looking "all free". Visible
  // tabs revalidate every 15s; the cache-first paint inside refresh() makes
  // this flicker-free.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') refreshGridThrottled();
    }, 15000);
    return () => clearInterval(id);
  }, [refreshGridThrottled]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const settleTakeaway = (orderId, payment) =>
    axios.post(`/restaurants/${restaurantId}/orders/${orderId}/settle`, payment)
      .then(() => { setSettlingOrder(null); fetchTakeaway(); fetchDelivery(); refreshTables(); })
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
  const posVoiceEnabled = voiceAgentOn(restaurant);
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
  gridVoiceRef.current = { tables, sheet, handleBill };

  const gridSpeak = useCallback((text) => {
    speakText(restaurantId, text); // shared mouth — queues behind other Sling lines
  }, [restaurantId]);

  const openTableByVoice = useCallback((tableNo, then) => {
    const g = gridVoiceRef.current;
    const t = (g.tables || []).find((x) => String(x.tableNumber) === String(tableNo));
    if (!t) { gridSpeak(`Table ${tableNo} nahi mila`); return; }
    playEarcon();
    if (then) setVoiceThen(then); // "table 4 pe do cappuccino" — OrderScreen runs the order part
    // A running table opens the order screen too, not the bill: saying a table's number
    // is how a captain starts an order, and on the bill sheet the rest of the sentence
    // was dropped, so a table with an order could not take another by voice (#264 bug 3).
    // The round joins the running session just as "+ Add items" does; the bill has its
    // own command ("table 4 ka bill").
    setOrdering(t);
    if (!t.status || t.status === 'free') {
      // Compound gets its own add-ack from the OrderScreen — don't ask twice.
      gridSpeak(then ? `Table ${tableNo} khol diya` : `Table ${tableNo} khol diya — kya order hai?`);
    } else {
      gridSpeak(then ? `Table ${tableNo} mein add kar raha hoon` : `Table ${tableNo} ka order chal raha hai — aur kya add karun?`);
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

  const handleGridVoice = useCallback(({ action, transcript, kind }) => {
    if (!action) return;
    // Server-decided: an answer to a permitted question, or a C9 refusal.
    if (action.action === 'speak') { gridSpeak(action.text || ''); return; }
    if (action.reason === 'not_heard' && action.text) { gridSpeak(action.text); return; }
    if (kind === 'question') { gridSpeak(ASK_ELSEWHERE); return; }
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
    // Dishes spoken while a running table's bill is open are that table's next round.
    const openSheet = gridVoiceRef.current.sheet;
    const namesADish = action.action === 'add_line' || (action.action === 'add_multi' && action.lines?.some((l) => !l.clarify));
    if (openSheet && namesADish) {
      setVoiceThen(action);
      setOrdering(openSheet);
      setSheet(null);
      return;
    }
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
    ...(serverDraftOn(restaurant) ? { postUtterance: postTurn } : {}),
    autoStart: voiceSticky, // auto-resume when coming back from an OrderScreen handoff
    createWakeEngine: wakeEngineFor(resolveWakeConfig(restaurant, import.meta.env)),
  });

  function afterPunch() {
    setOrdering(null);
    setResumedCart(null);
    // Grid only — the full refresh() (menu + offers + favorites + tables) is what
    // the refreshGridThrottled comment above documents as putting the punch POST
    // behind a queue of large GETs; the socket 'menu:availability_changed' handler
    // (onAvail) already covers the case where a punch actually changes the menu.
    refreshTables();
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
    refreshTables();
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

  // ── Takeaway tray (table mode) ───────────────────────────────────────────
  // The fetch now returns PAID counter orders too so Flash POS can build its
  // paid-waiting lane from the same poll. Table mode's tray is a settle queue,
  // so it filters back down to unpaid here.
  const unpaidTakeawayOrders = splitFlashLanes(takeawayOrders).openTabs;
  /** Where the takeaway tray sits relative to the floor. A table-led outlet reads
   *  the floor first and wants takeaway as a footnote under it; a takeaway-led one
   *  wants it up top. Per-store, because neither answer is right for both. */
  const takeawayBelow = !!restaurant?.flags?.spotMapTakeawayBelow;
  const takeawayTilesGrid = (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4">
      {unpaidTakeawayOrders.map((o) => {
        const startedAt = o.createdAt ? new Date(o.createdAt).getTime() : null;
        const overdue = startedAt ? isOverdue(startedAt, now, o.prepMinutes, tableLimitMin, prepBufferMin) : false;
        const channel = intakeChannel(o.intake);
        return (
          <button
            key={o._id}
            // Opens the token sheet (add items / void a line / settle) rather than
            // jumping to Settle. A takeaway order could be punched but never grown —
            // the one thing a dine-in spot has always allowed. Settle is one tap
            // further, from the same sheet Flash POS uses.
            onClick={() => setTokenTab(o)}
            aria-label={`Open ${channel ? `${channel.label} order` : 'takeaway'} ${o.tokenNumber ? `token ${o.tokenNumber}` : o.orderNumber} — add items or settle`}
            className={`relative flex flex-col items-start rounded-xl border bg-amber-50 p-3 text-left transition-colors hover:bg-amber-100 ${
              overdue ? 'snake-border border-red-400' : 'border-amber-300'
            }`}
          >
            {/* Seat this takeaway order at a free table (#9). On the tile itself so
                staff act where the token already is. stopPropagation — the tile
                opens Settle. */}
            <span
              role="button"
              tabIndex={0}
              aria-label={`Transfer ${o.tokenNumber ? `token ${o.tokenNumber}` : o.orderNumber} to a table`}
              title="Transfer to a table"
              onClick={(e) => { e.stopPropagation(); setMovingOrder(o); }}
              onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); setMovingOrder(o); } }}
              className="absolute top-1 right-1 z-10 flex h-6 items-center gap-1 rounded-full border border-amber-300 bg-white/90 px-2 text-[10px] font-black uppercase tracking-wide text-amber-700 hover:bg-white hover:text-amber-900"
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3 shrink-0" aria-hidden="true">
                <path d="M3 8h14" /><path d="M6 8v8" /><path d="M14 8v8" /><path d="M10 3v5" />
              </svg>
              Transfer
            </span>
            {startedAt && (
              <span
                className={`pointer-events-none absolute bottom-1 right-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none shadow-sm ${
                  overdue ? 'bg-red-600 text-white' : 'bg-white/90 text-gray-500 border border-gray-200'
                }`}
              >
                {elapsedLabel(startedAt, now)}
              </span>
            )}
            {channel && (
              <span
                className="mb-1 inline-block rounded-full px-1.5 py-0.5 text-[9px] font-black uppercase leading-none tracking-wide"
                style={{ background: channel.bg, color: channel.fg, border: `1px solid ${channel.border}` }}
              >
                {channel.label}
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
  /** The takeaway tray, margin following whichever side of the floor it lands on. */
  const takeawayTray = unpaidTakeawayOrders.length > 0 ? (
    <div className={takeawayBelow ? 'mt-3' : 'mb-3'}>
      <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-slate-500">Takeaway · {unpaidTakeawayOrders.length}</p>
      {takeawayTilesGrid}
    </div>
  ) : null;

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
            {/* Three states: no rider · named but still here · gone. Naming a rider
                no longer moves the order, so "named" needs its own look and a Send out. */}
            {!riderName ? (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setAssigningOrder(o); }}
                className="mt-1 rounded-md border border-blue-400 bg-white px-2 py-0.5 text-[11px] font-bold text-blue-700 hover:bg-blue-50"
              >
                Assign rider
              </button>
            ) : !o.delivery?.dispatchedAt ? (
              <span className="mt-1 flex w-full flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setAssigningOrder(o); }}
                  className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-800 hover:bg-amber-200"
                  title="Reassign rider"
                >
                  {riderName}
                </button>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); dispatchDelivery(o._id, o.status !== 'ready'); }}
                  className="rounded-md bg-amber-500 px-2 py-0.5 text-[11px] font-bold text-white hover:bg-amber-600"
                >
                  Send out
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setAssigningOrder(o); }}
                className="mt-1 rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold uppercase text-white hover:bg-blue-700"
                title="Reassign rider"
              >
                {riderName} · on the way
              </button>
            )}
          </div>
        );
      })}
    </div>
  );

  // Flash POS: one open token — add a round, void a line, label it, or settle.
  const tokenTabSheet = tokenTab ? (
    <TokenTabSheet
      restaurantId={restaurantId}
      order={tokenTab}
      onAddItems={(o) => {
        setTokenTab(null);
        // OrderScreen in add-round mode: punching POSTs /round instead of /orders/manual.
        setOrdering({ continueOrderId: o._id, tokenNumber: o.tokenNumber, label: `Token #${o.tokenNumber}` });
      }}
      onSettle={(o) => { setTokenTab(null); setSettlingOrder(o); }}
      onRefresh={fetchTakeaway}
      onClose={() => setTokenTab(null)}
    />
  ) : null;

  // Flash POS: a PAID token waiting to be handed over. No settle path — the money
  // is already taken; the actions are reprint and mark-collected (status → served,
  // which is what drops it off the paid-waiting lane).
  const paidTokenSheet = paidToken ? (
    <PaidTokenSheet
      restaurantId={restaurantId}
      order={paidToken}
      restaurant={restaurant}
      onRefresh={fetchTakeaway}
      onClose={() => setPaidToken(null)}
    />
  ) : null;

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
      customerName={settlingOrder.customerName || undefined}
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
    // Super Flash POS IS the whole screen for this mode — no token-lane home
    // to land on first, no "New order" tap to reach it, and no add-to-open-
    // token flow to route around (SettleSheet always collects payment before
    // punch inside SuperFlashScreen, so nothing punched here is ever left
    // open/unpaid — there is no "continue" case). `onPunched` just refreshes
    // the background token/order lists and stays put; SuperFlashScreen
    // already clears its own cart after a successful punch, so the screen is
    // immediately ready for the next customer. Mirrors the shape of QsrPosPage
    // (the equivalent single-screen counter POS) rather than FlashHome's
    // multi-lane model.
    if (superFlashActive) {
      return (
        <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
          <SuperFlashScreen
            restaurantId={restaurantId}
            target={takeawayTarget}
            menu={menu}
            categoryColors={categoryColors}
            presetCharges={presetCharges}
            offers={offers}
            restaurant={restaurant}
            fastKeys={fastKeys}
            initialCart={[]}
            onPunched={(data) => { refresh(); notifyPunch(data); }}
            onHold={handleHold}
            fullscreen={fullscreen}
            user={user}
            onSettleOpenChange={setSuperFlashSettling}
          />
          {punchPopup}
        </div>
      );
    }

    if (ordering) {
      return (
        <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
          <OrderScreen
            upsellSurface="flashPos"
            fullscreen={fullscreen}
            user={user}
            restaurantId={restaurantId}
            // `ordering` IS the target in this branch — a plain counter target from
            // "New order", a parked cart's own target on resume, or a token carrying
            // `continueOrderId` from the tab sheet's "+ Add items". Passing the
            // `takeawayTarget` constant here dropped that id, so add-round silently
            // punched a SECOND token instead of growing the open one.
            target={ordering}
            menu={menu}
            favorites={favorites}
            categoryColors={categoryColors}
            fastOrderMode="takeaway"
            fastKeys={fastKeys}
            presetCharges={presetCharges}
            offers={offers}
            restaurant={restaurant}
            initialCart={resumedCart ?? []}
            onPunched={(data) => { afterPunch(); notifyPunch(data); }}
            onBack={() => { setOrdering(null); setResumedCart(null); }}
            onHold={handleHold}
            voiceAutoStart={voiceSticky}
            voiceInitialAction={voiceThen}
            onVoiceInitialDone={() => setVoiceThen(null)}
          />
          {punchPopup}
        </div>
      );
    }
    return (
      <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
        <FlashHome
          orders={takeawayOrders}
          now={now}
          tableLimitMin={tableLimitMin}
          prepBufferMin={prepBufferMin}
          onNew={() => setOrdering(takeawayTarget)}
          onOpenTab={setTokenTab}
          onOpenPaid={setPaidToken}
          deliveryTiles={deliveryTilesGrid}
          deliveryCount={deliveryOrders.length}
        />
        {tokenTabSheet}
        {paidTokenSheet}
        {movingOrder && (
          <MoveToTableModal
            restaurantId={restaurantId}
            order={movingOrder}
            onClose={() => setMovingOrder(null)}
            onMoved={() => {
              // The token leaves the takeaway lane and the table flips to occupied.
              setMovingOrder(null);
              fetchTakeaway();
              refresh();
            }}
          />
        )}
        {takeawaySettleSheet}
        {riderPickerModal}
        {punchPopup}
      </div>
    );
  }

  // ── OrderScreen (dine_in / both mode) ───────────────────────────────────
  if (ordering) {
    // An add-round target is already complete — rebuilding it from `tableId` would
    // discard `continueOrderId` and turn the round into a new token.
    const target = ordering.continueOrderId
      ? ordering
      : ordering.tableId
        ? { tableId: ordering.tableId, tableNumber: ordering.tableNumber, label: `Spot ${ordering.tableNumber}`, isAc: ordering.isAc }
        : takeawayTarget;
    return (
      <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col">
        <OrderScreen
          fullscreen={fullscreen}
          user={user}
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
    <div ref={fillRef} style={fillH ? { height: fillH } : undefined} className="flex flex-col -mx-4 px-2 py-2 md:mx-0 md:p-3">
      {/* "Enable sound" prompt. This screen is the one a counter actually sits on
          all day, and it was the one screen WITHOUT the banner — so when the bell
          was refused here there was no way to grant it. Inline rather than
          floating: the corner belongs to the spot grid. Renders nothing once the
          browser has let a bell through. */}
      <AudioUnlockBanner inline />

      {/* Pending-approval notification bar — renders nothing when empty */}
      <PendingApprovalBar restaurantId={restaurantId} onChange={refresh} />

      {/* Top-right control: mobile = Edit-spots toggle; desktop = Full screen (hidden on /pos). */}
      {!fullscreen && (
        <div className="flex justify-end px-1 pb-1.5">
          {/* Mobile: Edit spots (reveals per-tile delete). */}
          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            aria-pressed={editMode}
            className={`md:hidden flex items-center gap-1.5 min-h-[38px] rounded-xl px-3 text-xs font-bold transition-colors ${editMode ? 'bg-gray-900 text-white' : 'bg-white text-slate-600 shadow-[0_1px_2px_rgba(12,10,9,0.06)]'}`}
          >
            {editMode ? 'Done' : 'Edit spots'}
          </button>
          {/* Desktop: Full screen. */}
          <button
            onClick={() => { window.location.href = '/pos'; }}
            aria-label="Full screen"
            className="hidden md:flex items-center gap-1.5 min-h-[44px] rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-500 hover:bg-slate-200 hover:text-slate-800 transition-colors cursor-pointer"
          >
            <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M8 3H5a2 2 0 0 0-2 2v3" />
              <path d="M21 8V5a2 2 0 0 0-2-2h-3" />
              <path d="M3 16v3a2 2 0 0 0 2 2h3" />
              <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
            </svg>
            Full screen
          </button>
        </div>
      )}

      <div ref={spotScrollRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain bg-transparent md:bg-slate-50 rounded-none md:rounded-xl px-1.5 pt-2 pb-24 md:p-3 md:pb-3 max-md:[scrollbar-width:none] max-md:[&::-webkit-scrollbar]:hidden">
        <PullIndicator state={pull.state} distance={pull.distance} />
        {!takeawayBelow && takeawayTray}
        {deliveryOrders.length > 0 && (
          <div className="mb-3">
            <p className="mb-1.5 text-xs font-bold uppercase tracking-wide text-blue-600">Delivery · {deliveryOrders.length}</p>
            {deliveryTilesGrid}
          </div>
        )}
        {!loading && (() => {
          const counts = spotCounts(tables); // counts read the FULL set so they don't change while filtering
          // Status dot per chip — these ARE the colour legend now (the old KEY strip is gone).
          const DOT = { free: '#22c55e', running: '#f59e0b', bill: '#6b7280' };
          // pl-16 when fullscreen clears FullScreenPos's floating fixed 44px
          // "Signed in as" avatar (absolute top-2 left-2) — this row scrolls
          // with the grid, but starts flush at the top on load, same as every
          // other fullscreen header this avatar had to be cleared from.
          return (
            <div className={`mb-3 flex items-center gap-1.5 md:overflow-x-auto ${fullscreen ? 'pl-16' : ''}`} role="tablist" aria-label="Filter spots">
              {SPOT_FILTERS.map((f) => {
                const active = spotFilter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSpotFilter(f.key)}
                    className={`flex min-h-[44px] flex-1 md:flex-none md:shrink-0 items-center justify-center md:justify-start gap-1.5 rounded-2xl md:rounded-lg px-2 md:px-3 text-[13px] md:text-sm font-bold transition-all shadow-[0_1px_2px_rgba(12,10,9,0.04),0_6px_16px_-12px_rgba(12,10,9,0.25)] md:shadow-none ${
                      active ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-300' : 'bg-white text-slate-600 hover:bg-slate-50 md:bg-slate-100 md:hover:bg-slate-200'
                    }`}
                  >
                    {DOT[f.key] && <span className="h-2 w-2 md:h-2.5 md:w-2.5 shrink-0 rounded-full" style={{ background: DOT[f.key] }} aria-hidden="true" />}
                    {f.label} <span className="tabular-nums opacity-70">{counts[f.key]}</span>
                  </button>
                );
              })}
              {/* Lucky-bill cycle position — desktop only (Edit moved to the top-right control on mobile).
                  In full screen the POS corner controls (fullscreen toggle + Exit, ~120px) are an
                  absolute overlay at top-right and sit on top of this row, so clear them. */}
              <LuckyBillCounter className={`hidden md:inline-flex ml-auto shrink-0 ${fullscreen ? 'mr-[136px]' : ''}`} />
            </div>
          );
        })()}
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
              className={`rb-clear-bottom-nav fixed left-4 z-40 flex items-center gap-2 rounded-full border px-4 py-3 shadow-lg transition-colors ${gridVoiceOn && !gridVoiceMuted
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
            tables={filterSpots(tables, spotFilter)}
            editMode={editMode}
            parkedCount={parked.length}
            onTapSpot={tapSpot}
            onAddSpot={() => setAddSpotOpen(true)}
            canAddSpot={canAddSpot}
            onOpenParked={() => setParkedOpen(true)}
            onDeleteSpot={handleDeleteSpot}
            highlightTableNumber={highlightTableNumber}
            now={now}
            limitMin={tableLimitMin}
            bufferMin={prepBufferMin}
            areaSections={!!restaurant?.flags?.spotMapAreaSections}
            shortLabels={!!restaurant?.flags?.spotMapShortLabels}
            largeTiles={!!restaurant?.flags?.spotMapLargeTiles}
          />
          </>
        )}
        {takeawayBelow && takeawayTray}
      </div>

      {/* RunningOrderSheet
          `sheet` is frozen at the moment the sheet was tapped open — table.runningTotal
          on it never moves again. `items` DOES refresh live (its own /bill fetch below,
          keyed on billRefetchKey), so the two drift apart the instant another device
          merges a table in or punches a round while this sheet is sitting open: the
          GST split recomputes off the fresh items, the grand total stays pinned at the
          stale figure, and the gap between them shows up as a wild "Round off" (a real
          report: subtotal ₹6822 vs a total frozen at ₹887, "round off" of -₹6276).
          Re-resolving against the live-polled `tables` array on every render keeps the
          total moving with the items instead of just the items. Falls back to `sheet`
          itself if this table has dropped out of the current poll (e.g. mid-transition). */}
      {sheet && (
        <RunningOrderSheet
          table={(() => {
            const live = tables.find((t) => String(t.tableId) === String(sheet.tableId)) || sheet;
            return sheetItems !== null ? { ...live, items: sheetItems } : live;
          })()}
          restaurantId={restaurantId}
          onAddItems={() => { setOrdering(sheet); setSheet(null); }}
          onBill={() => handleBill(sheet)}
          onClose={() => { setSheet(null); setSheetItems(null); refresh(); }}
          onItemsChanged={() => setBillRefetchKey((k) => k + 1)}
          freeTables={tables.filter((t) => (!t.status || t.status === 'free') && String(t.tableId) !== String(sheet.tableId))}
          occupiedTables={tables.filter((t) => t.status && t.status !== 'free' && !t.offlinePending && String(t.tableId) !== String(sheet.tableId))}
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
      {movingOrder && (
          <MoveToTableModal
            restaurantId={restaurantId}
            order={movingOrder}
            onClose={() => setMovingOrder(null)}
            onMoved={() => {
              // The token leaves the takeaway lane and the table flips to occupied.
              setMovingOrder(null);
              fetchTakeaway();
              refresh();
            }}
          />
        )}
        {/* Same sheet Flash POS uses — the takeaway tile opens it, and its
            "Bill & pay" hands off to the settle sheet below. */}
        {tokenTabSheet}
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
