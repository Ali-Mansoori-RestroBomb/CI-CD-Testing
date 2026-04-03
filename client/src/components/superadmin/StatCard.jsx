export default function StatCard({ label, value, subtext, accent }) {
  return (
    <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-card">
      <p className="text-xs font-medium uppercase tracking-wider text-gray-400">{label}</p>
      <p className={`mt-1 text-2xl font-bold tabular-nums ${accent || 'text-gray-900'}`}>{value}</p>
      {subtext && <p className="mt-1 text-xs text-gray-400">{subtext}</p>}
    </div>
  );
}
