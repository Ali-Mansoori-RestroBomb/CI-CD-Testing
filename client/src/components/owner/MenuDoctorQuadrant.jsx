const STYLES = {
  star: {
    bg: 'bg-amber-50',
    border: 'border-amber-200',
    badge: 'bg-amber-100 text-amber-800',
    icon: '⭐',
  },
  workhorse: {
    bg: 'bg-blue-50',
    border: 'border-blue-200',
    badge: 'bg-blue-100 text-blue-800',
    icon: '🔄',
  },
  puzzle: {
    bg: 'bg-purple-50',
    border: 'border-purple-200',
    badge: 'bg-purple-100 text-purple-800',
    icon: '🧩',
  },
  dog: {
    bg: 'bg-red-50',
    border: 'border-red-200',
    badge: 'bg-red-100 text-red-800',
    icon: '🐕',
  },
};

export default function MenuDoctorQuadrant({ quadrant, dishes, description }) {
  const s = STYLES[quadrant] || STYLES.dog;
  return (
    <div className={`${s.bg} rounded-2xl border ${s.border} p-4`}>
      <div className="mb-1 flex items-center gap-2">
        <span className="text-xl leading-none" aria-hidden>
          {s.icon}
        </span>
        <span className="font-semibold capitalize text-gray-900">{quadrant}</span>
        <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-medium ${s.badge}`}>{dishes.length}</span>
      </div>
      <p className="mb-3 text-xs text-gray-600">{description}</p>
      <div className="space-y-2">
        {dishes.slice(0, 6).map((d) => (
          <div key={d.id} className="rounded-xl bg-white/90 p-2.5 shadow-sm">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-sm font-medium text-gray-900">{d.name}</p>
              <span className="shrink-0 text-xs text-gray-500">{d.qty} sold</span>
            </div>
            <div className="mt-0.5 flex flex-col gap-0.5 sm:flex-row sm:items-center sm:justify-between">
              <span className="text-xs text-gray-500">{d.margin_pct}% margin</span>
              {d.ai_insight && (
                <span className="text-xs italic text-violet-700 sm:ml-2 sm:truncate sm:text-right">{d.ai_insight}</span>
              )}
            </div>
          </div>
        ))}
        {dishes.length > 6 && (
          <p className="pt-1 text-center text-xs text-gray-400">+{dishes.length - 6} more</p>
        )}
        {dishes.length === 0 && <p className="text-center text-xs text-gray-400">No dishes in this quadrant</p>}
      </div>
    </div>
  );
}
