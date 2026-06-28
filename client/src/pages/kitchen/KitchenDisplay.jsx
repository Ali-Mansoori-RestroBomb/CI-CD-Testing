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
