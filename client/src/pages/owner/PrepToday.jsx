import { useEffect, useState } from 'react';
import axios from '../../api/axiosInstance.js';
import PrepSlotCard from '../../components/owner/PrepSlotCard.jsx';
import { useAuthStore } from '../../store/authStore.js';

const SLOTS = ['Breakfast', 'Lunch', 'Evening', 'Dinner', 'Late Night'];

export default function PrepToday() {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const [pred, setPred] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!restaurantId) {
      setLoading(false);
      return;
    }
    axios
      .get(`/restaurants/${restaurantId}/brain/prep-today`)
      .then((r) => setPred(r.data))
      .catch(() => setPred(null))
      .finally(() => setLoading(false));
  }, [restaurantId]);

  if (loading) {
    return (
      <div className="p-6 space-y-4">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-40 bg-gray-100 rounded-2xl animate-pulse" />
        ))}
      </div>
    );
  }

  if (!pred) {
    return (
      <div className="p-6 text-center text-gray-400">
        Prep predictor unavailable. Brain service may be offline.
      </div>
    );
  }

  const activeSlots = SLOTS.filter((s) => pred.predictions?.[s]?.length > 0);

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Today&apos;s Prep Sheet</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          {pred.weekday} · Based on last {pred.summary?.data_weeks} weeks · +{pred.summary?.buffer_pct}%
          buffer
        </p>
      </div>

      <div className="mb-4 flex gap-4 text-sm text-gray-500 flex-wrap">
        <span className="flex items-center gap-1">
          <span className="text-green-600">●</span> High confidence
        </span>
        <span className="flex items-center gap-1">
          <span className="text-amber-600">◐</span> Medium
        </span>
        <span className="flex items-center gap-1">
          <span className="text-gray-400">○</span> Low
        </span>
      </div>

      <div className="space-y-4">
        {activeSlots.map((slot) => (
          <PrepSlotCard key={slot} slot={slot} items={pred.predictions[slot]} />
        ))}
      </div>

      {activeSlots.length === 0 && (
        <div className="text-center py-16 text-gray-400">
          <p className="text-sm">Not enough order history yet. Check back after more served or delivered orders.</p>
        </div>
      )}

      <p className="text-xs text-center text-gray-400 mt-6">Powered by RestroBomb Brain</p>
    </div>
  );
}
