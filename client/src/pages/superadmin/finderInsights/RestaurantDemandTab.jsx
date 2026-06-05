// client/src/pages/superadmin/finderInsights/RestaurantDemandTab.jsx
// "We sent you N" — per-restaurant viewed / I'm going / went.
export default function RestaurantDemandTab({ data }) {
  const rows = (data && data.rows) || [];
  if (rows.length === 0) {
    return <div className="rounded-xl border border-gray-100 bg-white p-8 text-center text-sm text-gray-400">No restaurant demand yet.</div>;
  }
  return (
    <div className="overflow-x-auto rounded-xl border border-gray-100 bg-white shadow-sm">
      <table className="w-full text-sm">
        <thead className="border-b border-gray-100 text-left text-xs uppercase text-gray-400">
          <tr><th className="p-3">Restaurant (slug)</th><th className="p-3 text-right">Viewed</th><th className="p-3 text-right">I'm going</th><th className="p-3 text-right">Went</th></tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-gray-50">
              <td className="p-3 font-medium text-gray-800">{r.restaurant_id}</td>
              <td className="p-3 text-right">{r.viewed}</td>
              <td className="p-3 text-right">{r.im_going}</td>
              <td className="p-3 text-right font-semibold text-emerald-600">{r.went}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
