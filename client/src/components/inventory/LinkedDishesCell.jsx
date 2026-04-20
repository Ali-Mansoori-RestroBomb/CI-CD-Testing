import { useState } from 'react';

function Pill({ tone, children }) {
  const toneClass = tone === 'red'
    ? 'bg-red-50 text-red-700 border-red-200'
    : tone === 'amber'
      ? 'bg-amber-50 text-amber-700 border-amber-200'
      : 'bg-gray-100 text-gray-700 border-gray-200';
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${toneClass}`}>
      {children}
    </span>
  );
}

function statusTone(d) {
  if (!d.isAvailable) return 'red';
  if (d.maxServable != null && d.maxServable < 5) return 'amber';
  return 'gray';
}

function statusLabel(d) {
  if (!d.isAvailable) return '⏸ sold out';
  if (d.maxServable != null) return `${d.maxServable} svg`;
  return '—';
}

export default function LinkedDishesCell({ dishes }) {
  const [open, setOpen] = useState(false);
  if (!dishes?.length) return <span className="text-gray-400 text-xs">No recipes</span>;

  const first = dishes.slice(0, 3);
  const overflow = dishes.length - first.length;

  return (
    <div className="flex flex-wrap items-center gap-1">
      {first.map((d) => (
        <Pill key={d.menuItemId} tone={statusTone(d)}>
          {d.name} · {statusLabel(d)}
        </Pill>
      ))}
      {overflow > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-xs font-medium text-primary-600 hover:underline"
        >
          +{overflow} more
        </button>
      )}
      {open && (
        <>
          <div className="fixed inset-0 z-40 bg-black/30" onClick={() => setOpen(false)} />
          <div className="fixed inset-y-0 right-0 z-50 w-full max-w-md overflow-y-auto border-l border-gray-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3">
              <h2 className="text-base font-semibold text-gray-900">Linked dishes</h2>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg p-1 text-gray-500 hover:bg-gray-100">×</button>
            </div>
            <ul className="divide-y divide-gray-100">
              {dishes.map((d) => (
                <li key={d.menuItemId} className="flex items-center justify-between px-4 py-2 text-sm">
                  <span>{d.name}</span>
                  <Pill tone={statusTone(d)}>{statusLabel(d)}</Pill>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
