// client/src/pages/superadmin/finderInsights/SearchIntelTab.jsx
import { num, pctStr } from './format.js';

function KeyVal({ obj }) {
  const entries = Object.entries(obj || {});
  if (entries.length === 0) return <span className="text-gray-300">—</span>;
  return (
    <div className="flex flex-wrap gap-2">
      {entries.map(([k, v]) => (
        <span key={k} className="rounded-full bg-gray-100 px-2.5 py-1 text-xs text-gray-700">{k}: <b>{v}</b></span>
      ))}
    </div>
  );
}

export default function SearchIntelTab({ data }) {
  const d = data || {};
  const top = d.top_queries || [];
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-gray-500">Total searches</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900">{num(d.total)}</div>
        </div>
        <div className="rounded-xl border border-gray-100 bg-white p-4 shadow-sm">
          <div className="text-xs text-gray-500">No-match rate</div>
          <div className="mt-1 text-2xl font-semibold text-gray-900">{pctStr(d.no_match_rate)}</div>
        </div>
      </div>
      <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h3 className="mb-2 text-sm font-semibold text-gray-700">By confidence</h3>
        <KeyVal obj={d.by_confidence} />
        <h3 className="mb-2 mt-4 text-sm font-semibold text-gray-700">By language</h3>
        <KeyVal obj={d.by_language} />
      </div>
      <div className="rounded-xl border border-gray-100 bg-white p-5 shadow-sm">
        <h3 className="mb-3 text-sm font-semibold text-gray-700">Top searches</h3>
        {top.length === 0 ? <div className="text-sm text-gray-400">No searches yet.</div> : (
          <ol className="space-y-1 text-sm">
            {top.map((row, i) => (
              <li key={i} className="flex justify-between border-b border-gray-50 py-1">
                <span className="text-gray-800">{row.q}</span>
                <span className="text-gray-400">{row.n}</span>
              </li>
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}
