// client/src/pages/superadmin/finderInsights/DemandGapTab.jsx
// Unmet demand: cuisine × area by search volume vs. unmet (low-match/no-match) count.
export default function DemandGapTab({ data }) {
  const rows = (data && data.rows) || [];
  if (rows.length === 0) {
    return <div className="rounded-xl border border-gray-100 bg-white p-8 text-center text-sm text-gray-400">No demand data yet.</div>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-400">
          <tr><th className="p-3">Cuisine</th><th className="p-3">Area</th><th className="p-3 text-right">Searches</th><th className="p-3 text-right">Unmet</th><th className="p-3 text-right">Unmet %</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const unmetPct = r.searches ? Math.round((r.unmet / r.searches) * 100) : 0;
            return (
              <tr key={i} className="border-b border-gray-50">
                <td className="p-3 font-medium text-gray-800">{r.cuisine || '—'}</td>
                <td className="p-3 text-gray-500">{r.area || 'Any'}</td>
                <td className="p-3 text-right">{r.searches}</td>
                <td className="p-3 text-right">{r.unmet}</td>
                <td className={`p-3 text-right font-medium ${unmetPct >= 50 ? 'text-red-600' : 'text-gray-700'}`}>{unmetPct}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
