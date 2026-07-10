// client/src/pages/kitchen/KitchenDisplay.jsx
import { useState, useEffect, useCallback } from 'react';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import { useSocket } from '../../hooks/useSocket.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';
import useKdsPlan from './useKdsPlan.js';
import useKitchenActions from './hooks/useKitchenActions.js';
import KdsBoard from './KdsBoard.jsx';
import { getLabels } from '../../utils/labels.js';
import useAggregatorRing from '../../hooks/useAggregatorRing.js';
import AggregatorRingModal from '../../components/aggregator/AggregatorRingModal.jsx';
import AudioUnlockBanner from '../../components/aggregator/AudioUnlockBanner.jsx';
import useKdsVoice from './voice/useKdsVoice.js';
import { getNextStatus } from './kitchenUtils.js';

export default function KitchenDisplay() {
  const user = useAuthStore((s) => s.user);
  const restaurant = useRestaurant();
  const restaurantId = user?.restaurantId;
  const socket = useSocket();
  const labels = getLabels(restaurant?.segment);

  const { plan, loading, error, refetch } = useKdsPlan({ restaurantId, socket });
  const [actionError, setActionError] = useState('');
  const { updateStatus } = useKitchenActions({ restaurantId, fetchOrders: refetch, setError: setActionError });

  const onAdvance = useCallback((orderId, nextStatus) => {
    updateStatus(orderId, nextStatus);
  }, [updateStatus]);

  const voiceEnabled = restaurant?.settings?.kds?.mode === 'smart' && !!restaurant?.settings?.kds?.voice?.enabled;
  const onVoiceCommand = useCallback((intent) => {
    if (intent !== 'done') return; // v1: only 'done' mutates; next/skip re-rank on refetch
    let nextTicket = null;
    for (const lane of plan?.lanes || []) { for (const t of lane.tickets || []) if (t.isNext) nextTicket = t; }
    if (!nextTicket) return;
    const ns = getNextStatus(nextTicket.status, nextTicket.orderType);
    if (ns) updateStatus(nextTicket.id, ns);
  }, [plan, updateStatus]);
  const { voiceOn, muted, lastHeard, toggleMute, start } = useKdsVoice({
    restaurantId, plan, enabled: voiceEnabled, onCommand: onVoiceCommand,
  });

  const { pendingOrder, secondsRemaining, dismiss } = useAggregatorRing({ screen: 'kds' });

  // Passive toast for availability flips — kitchen stays focused but sees stock changes.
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

  // Push notification registration (unchanged from the previous KDS).
  useEffect(() => {
    const KEY = 'rb-kds-push-registered';
    if (localStorage.getItem(KEY) || !restaurantId) return;
    import('../../utils/ownerPush.js').then(async ({ subscribeDashboardPush, isPushSupported }) => {
      if (!isPushSupported()) return;
      try {
        const result = await subscribeDashboardPush(axios, user);
        if (result.ok) localStorage.setItem(KEY, '1');
      } catch (_) {}
    });
  }, [restaurantId, user]);

  return (
    <>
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
        loading={loading}
        error={error || actionError}
        onAdvance={onAdvance}
        labels={labels}
      />
      <AudioUnlockBanner />
      <AggregatorRingModal order={pendingOrder} secondsRemaining={secondsRemaining} onResolved={dismiss} />
      {availabilityToast && (
        <div className="fixed bottom-6 right-6 z-50 rounded-lg bg-gray-900 px-4 py-2 text-sm font-medium text-white shadow-lg">
          Menu updated — {availabilityToast.count} item{availabilityToast.count > 1 ? 's' : ''} changed availability
        </div>
      )}
    </>
  );
}
