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

function PauseIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className="h-3 w-3 shrink-0 fill-current">
      <rect x="4" y="3" width="3" height="10" rx="1" />
      <rect x="9" y="3" width="3" height="10" rx="1" />
    </svg>
  );
}

function statusTone(d) {
  if (!d.isAvailable) return 'red';
  if (d.maxServable != null && d.maxServable < 5) return 'amber';
  return 'gray';
}

/**
 * The count is the BEST size still cookable, not the smallest and not an average —
 * the same fold that decides whether the dish stays on the menu. On a dish with
 * sizes that makes it an upper bound: "4" on a Biryani with 260 g of rice left is
 * four Halves, or two Fulls, and an operator who reads it as four Fulls is two
 * short. So a sized dish never shows the number on its own; it shows the size the
 * count is in. A dish with no sizes has nothing to qualify.
 *
 * The unit is spelled out. This read `{maxServable} svg` — the literal three
 * letters, so the cell said "4 svg" on screen. It is the one abbreviation on the
 * page and it abbreviates the only word that makes the number mean anything;
 * `maxServable` counts portions the kitchen can still serve, so the word is
 * "servings". Pre-existing, and this slice carried it through when the expression
 * moved into a component, which is as good as writing it.
 */
function StatusLabel({ dish }) {
  if (!dish.isAvailable) return <><PauseIcon /><span>sold out</span></>;
  if (dish.maxServable == null) return '—';
  return (
    <>
      {dish.maxServable} {dish.maxServable === 1 ? 'serving' : 'servings'}
      {dish.maxServableVariant ? (
        <span className="opacity-70">· {dish.maxServableVariant}</span>
      ) : null}
    </>
  );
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
          {d.name} · <StatusLabel dish={d} />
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
                  <Pill tone={statusTone(d)}><StatusLabel dish={d} /></Pill>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}
