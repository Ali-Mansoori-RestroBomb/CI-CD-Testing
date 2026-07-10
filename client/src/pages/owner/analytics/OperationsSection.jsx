import { useNavigate } from 'react-router-dom';

const money = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN')}`;

/** "Do this today · reorder" — purchase suggestions as an action card. */
export default function OperationsSection({ purchaseSuggestions = [] }) {
  const navigate = useNavigate();
  if (purchaseSuggestions.length === 0) return null;
  return (
    <div className="mb-3 rounded-2xl bg-gray-900 p-5 text-white">
      <h2 className="text-[16px] font-black">Do this today · reorder</h2>
      <p className="mb-3 text-[13px] text-gray-300">Based on usage &amp; current stock — before they hit zero.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-white/10 text-gray-400">
              <th className="pb-2 pr-4 font-semibold">Ingredient</th>
              <th className="pb-2 pr-4 font-semibold">Days left</th>
              <th className="pb-2 pr-4 text-right font-semibold">Order</th>
              <th className="pb-2 pr-4 text-right font-semibold">Est. cost</th>
            </tr>
          </thead>
          <tbody>
            {purchaseSuggestions.map((row, i) => {
              const urgent = row.daysOfStockLeft != null && row.daysOfStockLeft <= 3;
              return (
                <tr key={i} className="border-b border-white/5 last:border-0">
                  <td className="py-2 pr-4 font-medium">{row.name}</td>
                  <td className={`py-2 pr-4 tabular-nums font-bold ${urgent ? 'text-red-300' : 'text-gray-200'}`}>
                    {row.daysOfStockLeft != null ? `~${row.daysOfStockLeft} days` : 'N/A'}
                  </td>
                  <td className="py-2 pr-4 text-right tabular-nums text-amber-300">{row.suggestedOrderQty} {row.unit}</td>
                  <td className="py-2 pr-4 text-right tabular-nums text-gray-200">{money(row.estimatedCost)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button
        type="button"
        onClick={() => navigate('/inventory')}
        style={{ minHeight: 44 }}
        className="mt-4 rounded-xl bg-amber-500 px-4 text-[13px] font-black text-gray-900 transition hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
      >
        Review reorder list →
      </button>
    </div>
  );
}
