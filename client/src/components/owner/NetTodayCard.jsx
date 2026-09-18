import { useState, useEffect } from 'react';
import { getTodaySummary } from '../../api/todayReport.js';
import { expensesSummary } from '../../api/expenses.js';
import { useRestaurant } from '../../context/RestaurantContext.jsx';

const formatINR = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
function todayStr() {
  return new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD (local)
}

export default function NetTodayCard({ restaurantId }) {
  const restaurant = useRestaurant();
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    // Wait for the restaurant to load: firing before it does would fire a
    // { preset: 'today' } request without tz, then re-fire with tz once the
    // restaurant arrives — two calls instead of one that shares TodayReportCard's.
    if (!restaurantId || !restaurant) return undefined;
    let alive = true;
    const t = todayStr();
    Promise.all([
      getTodaySummary(restaurantId, {
        preset: 'today',
        ...(restaurant?.settings?.timezone ? { tz: restaurant.settings.timezone } : {}),
      }),
      expensesSummary(restaurantId, { from: t, to: t }),
    ])
      .then(([report, exp]) => {
        if (!alive) return;
        const sales = report.data?.totals?.revenue || 0;
        const expenses = exp.data?.byType?.expense?.total || 0;
        setData({ sales, expenses, net: sales - expenses });
        setFailed(false);
      })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [restaurantId, restaurant, restaurant?.settings?.timezone]);

  if (failed) return null; // operational card — fail quietly
  if (!data) {
    return <div className="mb-6 h-24 animate-pulse rounded-2xl bg-gray-100" />;
  }

  const netPositive = data.net >= 0;
  return (
    <section className="mb-6 grid grid-cols-3 gap-3">
      <Tile label="Sales today" value={formatINR(data.sales)} />
      <Tile label="Expenses today" value={formatINR(data.expenses)} />
      <Tile label="Net" value={formatINR(data.net)} tone={netPositive ? 'good' : 'bad'} />
    </section>
  );
}

function Tile({ label, value, tone }) {
  const valueClass = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-700' : 'text-gray-900';
  return (
    <div className="rounded-2xl border border-gray-100 bg-white p-4 shadow-card max-md:border-0 max-md:p-3 max-md:shadow-[0_1px_2px_rgba(12,10,9,0.05),0_12px_26px_-16px_rgba(12,10,9,0.3)]">
      <p className="text-xs font-medium uppercase tracking-wide text-gray-500 max-md:text-[10px]">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums tracking-tight break-words max-md:text-[19px] ${valueClass}`}>{value}</p>
    </div>
  );
}
