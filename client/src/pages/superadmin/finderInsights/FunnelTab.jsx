// client/src/pages/superadmin/finderInsights/FunnelTab.jsx
// The visit funnel: viewed → going → went → tagged, with conversion at each step.
// going/went/tagged come from the Mongo intent loop; viewed from finder_events.

export default function FunnelTab({ data }) {
  if (!data || data.error) {
    return <p className="text-sm text-gray-500">No funnel data yet.</p>;
  }
  const steps = [
    { key: 'viewed', label: 'Viewed',     value: data.viewed || 0 },
    { key: 'going',  label: "I'm going",  value: data.going || 0,  rate: data.rates?.view_to_going,  from: 'of viewed' },
    { key: 'went',   label: 'Went',       value: data.went || 0,   rate: data.rates?.going_to_went,  from: 'of going' },
    { key: 'tagged', label: 'Tagged',     value: data.tagged || 0, rate: data.rates?.went_to_tagged, from: 'of went' },
  ];
  const max = Math.max(1, ...steps.map((s) => s.value));

  return (
    <div className="max-w-2xl space-y-3">
      {steps.map((s) => (
        <div key={s.key} className="rounded-xl border border-gray-200 bg-white p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium text-gray-900">{s.label}</span>
            <span className="text-2xl font-semibold tabular-nums text-gray-900">{s.value}</span>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-orange-500"
              style={{ width: `${Math.round((s.value / max) * 100)}%` }} />
          </div>
          {s.rate != null && (
            <p className="mt-1.5 text-xs text-gray-500">
              <span className="font-medium text-gray-700">{Math.round(s.rate * 100)}%</span> {s.from}
            </p>
          )}
        </div>
      ))}
      <p className="pt-1 text-xs text-gray-400">
        Going / Went / Tagged come from the visit-intent loop. The
        {' '}<span className="font-medium">Going → Went</span> rate is the loop&apos;s health — watch it weekly.
      </p>
    </div>
  );
}
