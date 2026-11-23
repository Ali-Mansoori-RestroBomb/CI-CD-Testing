// client/src/pages/kitchen/KitchenDisplay.jsx
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import PageHeader from '../../components/ui/PageHeader.jsx';
import Alert from '../../components/ui/Alert.jsx';
import Badge from '../../components/ui/Badge.jsx';
import Button from '../../components/ui/Button.jsx';
import usePullToRefresh from '../../hooks/usePullToRefresh.js';
import PullIndicator from '../../components/ui/PullIndicator.jsx';
import useKitchenOrders from './hooks/useKitchenOrders.js';
import useKitchenActions from './hooks/useKitchenActions.js';
import useKdsPlan from './useKdsPlan.js';
import { isHubOrigin } from '../../services/hubOrigin.js';
import { useHubOrders } from '../../services/hubOrders.js';
import RailView from './RailView.jsx';
import CafeView from './CafeView.jsx';
import KdsBoard from './KdsBoard.jsx';
import UnifiedBoard from './unified/UnifiedBoard.jsx';
import { useFillHeight } from './unified/useBoardViewport.js';
import KdsOrderHeadline from './components/KdsOrderHeadline.jsx';
import OrderAge from './components/OrderAge.jsx';
import { kdsDeviceSession } from '../../utils/kdsDeviceToken.js';
import { getLabels } from '../../utils/labels.js';
import { sortByUrgency, getNextStatus, statusVariant } from './kitchenUtils.js';
import useAggregatorRing from '../../hooks/useAggregatorRing.js';
import AggregatorRingModal from '../../components/aggregator/AggregatorRingModal.jsx';
import AudioUnlockBanner from '../../components/aggregator/AudioUnlockBanner.jsx';
import useKdsVoice from './voice/useKdsVoice.js';

export default function KitchenDisplay() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  // A paired kitchen screen has no user to take the id from — it comes from the
  // device token instead, via /kds/bootstrap. A human always has user.restaurantId
  // (ProtectedOwner guarantees it), so the fallback never fires for one.
  const restaurantId = user?.restaurantId || restaurant?._id;
  const socket = useSocket();

  const kitchenSettings = restaurant?.settings?.kitchen;
  const railMode = kitchenSettings?.railModeEnabled === true;
  const counterMode = restaurant?.segment === 'cafe' || restaurant?.segment === 'qsr' || kitchenSettings?.cafeMode === true;
  const labels = getLabels(restaurant?.segment);
  const stations = kitchenSettings?.stations || [];
  // Gates the board changes that are visible without anyone opting in — see
  // flags.kitchenBoardV2 in the Restaurant schema for what is and is not behind it.
  const boardV2 = restaurant?.flags?.kitchenBoardV2 === true;
  // One board for every store, replacing the rail / cafe / plain boards below
  // for flagged outlets only — see Restaurant.flags.unifiedKds.
  const unified = restaurant?.flags?.unifiedKds === true;

  // The adaptive (Sling) board is opt-in per store. Off — which is every store that
  // has not been switched over — the rail / cafe / fallback boards below are exactly
  // what they were, so turning voice on for one pilot store cannot change anyone
  // else's kitchen screen.
  // The hub (offline LAN server) has no plan endpoint — a smart board there falls back
  // to the hub's plain order list rather than rendering an empty plan.
  const hubMode = isHubOrigin();
  const smartMode = !hubMode && restaurant?.settings?.kds?.mode === 'smart';

  // All useState hooks declared unconditionally (React rules of hooks)
  const [activeStation, setActiveStation] = useState('All');
  const [riders, setRiders] = useState([]);
  const [orderTypeFilter, setOrderTypeFilter] = useState('all');

  const chefCount = useMemo(() => {
    if (activeStation === 'All') {
      return stations.reduce((sum, s) => sum + (s.chefCount || 2), 0) || 4;
    }
    const s = stations.find((st) => st.name === activeStation);
    return s?.chefCount || 2;
  }, [activeStation, stations]);

  // A hub origin has no cloud `/orders` endpoint at all — the hub's whole design is
  // "compute nothing, store and forward". `useKitchenOrders` is still called
  // unconditionally (rules of hooks), but handed `restaurantId: null` on a hub, which
  // makes its own fetch/socket-listener guards (`if (!restaurantId) return`) turn it
  // into a no-op rather than pinging a route the hub answers with a 503 on every
  // reconnect event. `useHubOrders` is the mirror image: it no-ops off a hub origin.
  // Off a hub origin this whole block reduces to exactly what it was before — one
  // hook doing nothing, the other doing everything, same as always.
  // Smart mode is off on a hub origin (see `smartMode` above), so at most one of the
  // three sources below is live: the per-order list, the smart-mode plan, or the hub.
  const cloudKitchen = useKitchenOrders({
    restaurantId: hubMode ? null : restaurantId, railMode, activeStation, socket,
    trackPayment: kitchenSettings?.kds?.ticketColors?.enabled === true || kitchenSettings?.kds?.unpaidRing === true,
  });
  const hubKitchen = useHubOrders(socket);

  const orders = hubMode ? hubKitchen.orders : cloudKitchen.orders;
  // The cafe "make next" batching queue is computed cloud-side (todayReport-style
  // aggregation) — the hub has no equivalent, so a hub-origin cafe/qsr board falls
  // through to the generic per-order grid below rather than crashing on a shape it
  // was never given.
  const cafeMakeNext = hubMode ? null : cloudKitchen.cafeMakeNext;
  const loading = hubMode ? hubKitchen.loading : cloudKitchen.loading;
  const fetchOrders = hubMode ? hubKitchen.fetchOrders : cloudKitchen.fetchOrders;

  /**
   * Fix-round IMPORTANT 2: hub mode is read-only for status changes — there is no
   * hub route for "mark ready"/"wave done"/etc., and wiring one needs a new op type
   * the cloud's dispatch does not accept, which is a design decision beyond this
   * batch. Silently swallowing the failure (the previous `setError: () => {}` no-op)
   * made every action button look broken rather than intentionally limited — a chef
   * tapping "Mark ready" for two hours with no ticket ever clearing and no
   * explanation reads as a frozen screen, which is worse than not having the button.
   *
   * So in hub mode, none of these seven actions is even attempted (there is no route
   * to fail against) — each is replaced with one function that says plainly, in the
   * same banner every other error uses, why nothing happened.
   */
  const [hubActionNotice, setHubActionNotice] = useState('');
  const HUB_ACTIONS_LOCKED_MSG =
    "Ticket status can't be changed while the internet is down — this board is showing live orders, read-only.";
  const hubActionBlocked = useCallback(() => setHubActionNotice(HUB_ACTIONS_LOCKED_MSG), []);

  const error = hubMode ? (hubActionNotice || hubKitchen.error) : cloudKitchen.error;
  const setError = cloudKitchen.setError;
  // Urgency re-render tick and menu stock map are both driven independently of which
  // order source is active (the tick is a bare interval; the stock map only ever
  // updates off a `menu:stock_update` socket event the hub does not emit), so both
  // stay sourced from `cloudKitchen` in every mode rather than being duplicated.
  const { tick, stockMap } = cloudKitchen;

  // Only one of the two cloud data sources actually talks to the server: both hooks
  // no-op on a null restaurantId, so a smart-mode board does not also pull the
  // full order list every 15s (and vice versa).
  const { plan, loading: planLoading, error: planError, refetch: refetchPlan } =
    useKdsPlan({ restaurantId: smartMode ? restaurantId : null, socket });

  const refreshBoards = useCallback(() => {
    fetchOrders();
    if (smartMode) refetchPlan();
  }, [fetchOrders, refetchPlan, smartMode]);

  // Installed tills have no browser refresh; the board is also the screen most hurt
  // by a dropped socket event on mobile data.
  const pull = usePullToRefresh(refreshBoards);
  const fitRef = useRef(null);
  const fitHeight = useFillHeight(fitRef, { enabled: unified });

  const cloudActions = useKitchenActions({ restaurantId, fetchOrders: refreshBoards, setError });
  const { updateStatus, markWaveDone, markBatchDone, markCafeItemsDone, assignRider, kitchenReject, bulkStart } = hubMode
    ? {
        updateStatus: hubActionBlocked, markWaveDone: hubActionBlocked, markBatchDone: hubActionBlocked,
        markCafeItemsDone: hubActionBlocked, assignRider: hubActionBlocked, kitchenReject: hubActionBlocked,
        bulkStart: hubActionBlocked,
      }
    : cloudActions;

  const onAdvance = useCallback((orderId, nextStatus) => {
    updateStatus(orderId, nextStatus);
  }, [updateStatus]);
  // flags.posVoiceSpine is the master switch: off means no voice on this screen either.
  const voiceEnabled =
    smartMode &&
    !!restaurant?.settings?.kds?.voice?.enabled &&
    restaurant?.flags?.posVoiceSpine === true;

  // Prevent duplicate voice actions while a request is pending.
  const voiceActionInFlightRef = useRef(false);
  const lastVoiceDoneTicketRef = useRef(null);
  const announceNextTicketRef = useRef(null);
  const announceTicketRef = useRef(null);
  const onVoiceCommand = useCallback(async (intent) => {
    if (voiceActionInFlightRef.current) return;

    if (!['done', 'hold', 'skip', 'next', 'repeat'].includes(intent)) return;

    voiceActionInFlightRef.current = true;

    try {
      if (intent === 'next' || intent === 'repeat') {
        await announceNextTicketRef.current?.();
        return;
      }
      if (intent === 'hold') {
  await axios.post(
    `/restaurants/${restaurantId}/orders/kitchen/voice-action`,
    { action: 'pause' }
  );
  return;
}

if (intent === 'skip') {
  const { data } = await axios.post(
    `/restaurants/${restaurantId}/orders/kitchen/voice-action`,
    { action: 'skip' }
  );

  const promotedOrderId = data?.queue?.inProgress?.orderId;

  if (promotedOrderId) {
    await announceTicketRef.current?.(promotedOrderId);
  }

  return;
}

      const { data } = await axios.post(
        `/restaurants/${restaurantId}/orders/kitchen/voice-action`,
        { action: 'done' }
      );

      const completedTicket = data?.completedTicket;

      if (!completedTicket?.orderId) {
        throw new Error('No active kitchen ticket was completed.');
      }

      const ticketId = String(completedTicket.orderId);

      if (lastVoiceDoneTicketRef.current === ticketId) return;

      lastVoiceDoneTicketRef.current = ticketId;

      try {
        await updateStatus(ticketId, 'ready');
      } catch (error) {
        lastVoiceDoneTicketRef.current = null;
        throw error;
      }
  } catch (error) {
      setError(
        error.response?.data?.error ||
        'Could not process the kitchen voice command.'
      );
    } finally {
      voiceActionInFlightRef.current = false;
    }
  }, [restaurantId, plan, updateStatus, setError]);

  const {
  voiceOn,
  muted,
  lastHeard,
  toggleMute,
  start,
  announceNextTicket,
  announceTicket,
} = useKdsVoice({
    restaurantId, plan, enabled: voiceEnabled, socket, onCommand: onVoiceCommand,
  });
  announceNextTicketRef.current = announceNextTicket;
  announceTicketRef.current = announceTicket;
  const { pendingOrder, secondsRemaining, dismiss } = useAggregatorRing({ screen: 'kds' });
  const ringOverlay = (
    <>
      <AudioUnlockBanner />
      <AggregatorRingModal order={pendingOrder} secondsRemaining={secondsRemaining} onResolved={dismiss} />
    </>
  );

  // Fetch riders for non-kitchen roles (owner/manager need rider assignment)
  const fetchRiders = useCallback(() => {
    if (!restaurantId) return;
    axios.get(`/restaurants/${restaurantId}/riders`, { params: { active: 'true' } })
      .then(({ data }) => setRiders(data))
      .catch(() => {});
  }, [restaurantId]);
  useEffect(() => { if (user?.role !== 'kitchen') fetchRiders(); }, [fetchRiders, user?.role]);

  // Push notification registration
  useEffect(() => {
    const KEY = 'rb-kds-push-registered';
    // `!user` is the paired-screen case: a push subscription belongs to a person,
    // and prompting for notification permission on an unattended TV — with no one
    // to answer and nowhere for the notification to go — is not a thing to do.
    if (localStorage.getItem(KEY) || !restaurantId || !user) return;
    import('../../utils/ownerPush.js').then(async ({ subscribeDashboardPush, isPushSupported }) => {
      if (!isPushSupported()) return;
      try {
        const result = await subscribeDashboardPush(axios, user);
        if (result.ok) localStorage.setItem(KEY, '1');
      } catch (_) {}
    });
  }, [restaurantId, user]);

  // Passive toast for availability flips — kitchen stays focused on orders but sees stock changes.
  const [availabilityToast, setAvailabilityToast] = useState(null);
  useEffect(() => {
    if (!socket) return;
    const handler = (payload) => {
      const count = payload?.changes?.length || 0;
      if (!count) return;
      setAvailabilityToast({ count, ts: Date.now() });
      setTimeout(() => {
        setAvailabilityToast((cur) => (cur && Date.now() - cur.ts >= 3900 ? null : cur));
      }, 4000);
    };
    socket.on('menu:availability_changed', handler);
    return () => { socket.off('menu:availability_changed', handler); };
  }, [socket]);

  const availabilityToastEl = availabilityToast ? (
    <div className="fixed bottom-6 right-6 z-50 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white shadow-lg">
      Menu updated — {availabilityToast.count} item{availabilityToast.count > 1 ? 's' : ''} changed availability
    </div>
  ) : null;

  // Unified board (flags.unifiedKds) — one board for every store; replaces the
  // rail / cafe / plain boards below for flagged outlets only.
  if (unified) {
    return (
      <>
        <PullIndicator state={pull.state} distance={pull.distance} />
        {/* The unified board fits the screen and pages instead of scrolling: this
            box runs from where it starts to the bottom of the window (less the
            surrounding padding), and the board fills it. */}
        <div ref={fitRef} data-testid="kds-unified-fit" className="flex min-h-0 flex-col overflow-hidden"
          style={fitHeight ? { height: `${fitHeight}px` } : undefined}>
        {/* In the page flow, above the cards — floating, it covered the last ticket. */}
        <div className="shrink-0"><AudioUnlockBanner inline /></div>
        <div className="min-h-0 flex-1">
        <UnifiedBoard
          orders={orders} restaurantId={restaurantId}
          settings={{ readyClearMinutes: 3, batchSameItems: false, stationSplit: true, serveStep: false, ...(kitchenSettings?.kds || {}) }}
          railMode={railMode} autoFireBufferMinutes={kitchenSettings?.autoFireBufferMinutes ?? 3}
          fetchOrders={fetchOrders} updateStatus={updateStatus}
          readOnly={hubMode} onReadOnlyTap={hubActionBlocked}
          loading={loading} error={error} labels={labels}
          isScreen={!!kdsDeviceSession(user)}
        />
        </div>
        </div>
        <AggregatorRingModal order={pendingOrder} secondsRemaining={secondsRemaining} onResolved={dismiss} />
        {availabilityToastEl}
      </>
    );
  }

  // Adaptive board (Sling) — ranked lanes + optional voice control
 if (smartMode && !counterMode && !cafeMakeNext) {
    return (
      <>
        <PullIndicator state={pull.state} distance={pull.distance} />
        {voiceEnabled && (
          <div className="mb-3 flex items-center gap-3 text-sm">
            {!voiceOn ? (
              <button type="button" onClick={start} className="rounded-lg bg-primary-600 px-3 py-1.5 font-semibold text-white">
                Start voice
              </button>
            ) : (
              <button type="button" onClick={toggleMute} className={`rounded-lg px-3 py-1.5 font-semibold ${muted ? 'bg-gray-200 text-gray-600' : 'bg-green-100 text-green-700'}`}>
                {muted ? 'Muted' : 'Listening…'}
              </button>
            )}
            {lastHeard && <span className="text-gray-500">heard: "{lastHeard}"</span>}
          </div>
        )}
        <KdsBoard
          plan={plan}
          loading={planLoading}
          error={planError || error}
          onAdvance={onAdvance}
          labels={labels}
        />
        {ringOverlay}
        {availabilityToastEl}
      </>
    );
  }

  // Rail mode
  if (railMode) {
    return (
      <>
        <PullIndicator state={pull.state} distance={pull.distance} />
        <RailView
          orders={orders} loading={loading} error={error}
          labels={labels} stations={stations} activeStation={activeStation}
          setActiveStation={setActiveStation} chefCount={chefCount}
          counterMode={counterMode} stockMap={stockMap}
          markWaveDone={markWaveDone} markBatchDone={markBatchDone}
          updateStatus={updateStatus} kitchenReject={kitchenReject} bulkStart={bulkStart}
        />
        {ringOverlay}
        {availabilityToastEl}
      </>
    );
  }

  // Cafe / QSR mode
  if (counterMode && cafeMakeNext) {
    return (
      <>
        <PullIndicator state={pull.state} distance={pull.distance} />
        {voiceEnabled && (
  <div className="mb-3 flex items-center gap-3 text-sm">
    {!voiceOn ? (
      <button
        type="button"
        onClick={start}
        className="rounded-lg bg-primary-600 px-3 py-1.5 font-semibold text-white"
      >
        Start voice
      </button>
    ) : (
      <button
        type="button"
        onClick={toggleMute}
        className={`rounded-lg px-3 py-1.5 font-semibold ${
          muted ? 'bg-gray-200 text-gray-600' : 'bg-green-100 text-green-700'
        }`}
      >
        {muted ? 'Muted' : 'Listening…'}
      </button>
    )}
    {lastHeard && (
      <span className="text-gray-500">heard: "{lastHeard}"</span>
    )}
  </div>
)}
        <CafeView
          orders={orders} cafeMakeNext={cafeMakeNext} loading={loading} error={error}
          labels={labels} counterMode={counterMode} chefCount={chefCount} boardV2={boardV2}
          stations={stations} activeStation={activeStation} setActiveStation={setActiveStation}
          markCafeItemsDone={markCafeItemsDone} updateStatus={updateStatus}
          kitchenReject={kitchenReject} bulkStart={bulkStart}
          spotServe={!!restaurant?.flags?.spotMapOrdering}
          restaurantId={restaurantId}
          fetchOrders={fetchOrders}
        />
        {ringOverlay}
        {availabilityToastEl}
      </>
    );
  }

  // Generic fallback (non-rail, non-cafe) — inline for now
  const sortedOrders = orders.length && orders[0]?.priorityLabel ? orders : sortByUrgency(orders);
  const filteredOrders = orderTypeFilter === 'all'
    ? sortedOrders
    : sortedOrders.filter((o) => o.orderType === orderTypeFilter);

  return (
    <div className="mx-auto max-w-6xl">
      <PullIndicator state={pull.state} distance={pull.distance} />
      <PageHeader title={labels.kitchen} description="Active orders — do #1 first" />
      {error && <Alert variant="error" className="mb-6">{error}</Alert>}
      {/* Stations are not a rail-mode idea. This board had no station picker at all,
          so an outlet that had defined stations could still only ever see the whole
          kitchen's work on one screen. Rendered only when stations exist, so a shop
          that has not defined any sees exactly what it saw before. */}
      {boardV2 && stations.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setActiveStation('All')}
            className={`min-h-[44px] rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === 'All' ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
          >
            All
          </button>
          {stations.map((s) => (
            <button
              key={s.name}
              type="button"
              onClick={() => setActiveStation(s.name)}
              className={`min-h-[44px] rounded-lg px-4 py-2 text-sm font-medium transition-colors ${activeStation === s.name ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}
            >
              {s.name}
            </button>
          ))}
        </div>
      )}
      {!loading && orders.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {['all', 'dine_in', 'counter', 'delivery'].map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setOrderTypeFilter(f)}
              className={`rounded-lg border px-3 py-1.5 text-sm font-medium ${orderTypeFilter === f ? 'border-primary-600 bg-primary-50 text-primary-700' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'}`}
            >
              {f === 'all' ? 'All' : f === 'dine_in' ? 'Dine-in' : f === 'counter' ? 'Counter' : 'Delivery'}
            </button>
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {filteredOrders.map((order) => {
          const nextStatus = getNextStatus(order.status, order.orderType);
          return (
            <div key={order._id} className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <KdsOrderHeadline order={order} primaryClassName="font-mono text-lg font-bold text-gray-900" />
                <Badge variant={statusVariant(order.status)}>{order.status}</Badge>
              </div>
              <p className="text-sm text-gray-500">
                {order.orderType === 'counter' ? 'Counter' : order.orderType === 'delivery' ? 'Delivery' : `Table ${order.tableNumber}`}
              </p>
              <OrderAge createdAt={order.createdAt} className="mb-1" warnAfterMin={order.status === 'ready' ? 15 : 30} />
              <ul className="mb-3 text-sm text-gray-700">
                {(order.items || []).slice(0, 5).map((item, i) => (
                  <li key={i}>
                    {'\u00d7'}{item.quantity} {item.name}
                    {/* BUG-003: this fallback board (non-rail, non-cafe \u2014 or cafe
                        segments while cafeMakeNext is unavailable, e.g. offline/hub
                        mode) never rendered the per-item kitchen note at all, even
                        though it prints correctly on the KOT (kot.service.js reads
                        the same item.instructions). CafeView/RailView already show
                        it \u2014 same pattern here. */}
                    {item.instructions && <span className="block text-xs font-normal text-gray-500">{item.instructions}</span>}
                  </li>
                ))}
                {(order.items || []).length > 5 && <li className="text-xs text-gray-400">+{order.items.length - 5} more</li>}
              </ul>
              {nextStatus && (
                <Button size="sm" className="w-full" onClick={() => updateStatus(order._id, nextStatus)}>
                  Mark {nextStatus}
                </Button>
              )}
            </div>
          );
        })}
      </div>
      {ringOverlay}
      {availabilityToastEl}
    </div>
  );
}
