import { useEffect, useState } from 'react';
import { useAuthStore } from '../../../store/authStore.js';
import { getCompetitorRadar } from '../../../api/marketingKit.js';

function Star() {
  return (
    <svg viewBox="0 0 20 20" width="13" height="13" className="text-amber-500" fill="currentColor" aria-hidden="true">
      <path d="M10 1.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L10 14.9 4.8 17.6l1-5.8L1.5 7.7l5.9-.9z" />
    </svg>
  );
}

function Rating({ value, count }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className="font-semibold tabular-nums text-gray-900">{Number(value).toFixed(1)}</span>
      <Star />
      {count != null ? <span className="text-xs text-gray-400">({count})</span> : null}
    </span>
  );
}

export default function CompetitorRadarCard() {
  const restaurantId = useAuthStore((s) => s.user?.restaurantId);
  const [d, setD] = useState(null);

  useEffect(() => {
    if (!restaurantId) return;
    getCompetitorRadar(restaurantId).then(setD).catch(() => setD(null));
  }, [restaurantId]);

  if (!d || d.available === false) return null;
  const { you, topNearby = [], reviewsToOvertake } = d;
  if (!you && topNearby.length === 0) return null;

  return (
    <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-card">
      <h2 className="mb-3 text-lg font-semibold text-gray-900">How you compare nearby</h2>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-8">
        {you ? (
          <div className="flex items-center justify-between gap-3 sm:justify-start">
            <span className="text-sm font-semibold text-primary-700">You</span>
            <Rating value={you.rating} count={you.count} />
          </div>
        ) : null}
        {topNearby.map((c) => (
          <div key={c.name} className="flex items-center justify-between gap-3 sm:justify-start">
            <span className="min-w-0 truncate text-sm text-gray-600">{c.name}</span>
            <Rating value={c.rating} count={c.count} />
          </div>
        ))}
      </div>
      {reviewsToOvertake ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          ~{reviewsToOvertake.reviews} more 5-star reviews to overtake <span className="font-semibold">{reviewsToOvertake.competitor}</span>.
        </p>
      ) : null}
    </section>
  );
}
