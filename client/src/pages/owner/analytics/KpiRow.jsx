import DeltaChip from './DeltaChip.jsx';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

export default function KpiRow({ overview, comparisonLabel = 'vs last period' }) {
  const c = overview?.comparison || {};
  const Tile = ({ label, value, cur, prev }) => (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 text-center">
      <div className="text-[12px] font-bold text-gray-500">{label}</div>
      <div className="my-1 text-2xl font-black tabular-nums text-gray-900">{value}</div>
      <div className="text-[11px]">
        <DeltaChip current={cur} previous={prev} /> <span className="text-gray-400">{comparisonLabel}</span>
      </div>
    </div>
  );
  return (
    <div className="mb-4 grid grid-cols-3 gap-3">
      <Tile label="Sales" value={money(overview?.totalRevenue)} cur={overview?.totalRevenue} prev={c.totalRevenue} />
      <Tile label="Orders" value={(overview?.orderCount ?? 0).toLocaleString('en-IN')} cur={overview?.orderCount} prev={c.orderCount} />
      <Tile label="Avg bill" value={money(overview?.aov)} cur={overview?.aov} prev={c.aov} />
    </div>
  );
}
