import { CONFIDENCE } from '../../pages/owner/prepSheet.js';

// Confidence shown as a real inline-SVG mark (filled disc / half disc / ring) — never an
// emoji glyph — paired with its plain-word label.
function ConfidenceMark({ level }) {
  const color = level === 'high' ? '#059669' : level === 'medium' ? '#d97706' : '#9ca3af';
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" className="shrink-0">
      <circle cx="6" cy="6" r="5" fill="none" stroke={color} strokeWidth="1.5" />
      {level === 'high' && <circle cx="6" cy="6" r="5" fill={color} />}
      {level === 'medium' && <path d="M6 1 A5 5 0 0 0 6 11 Z" fill={color} />}
    </svg>
  );
}

function ProgressPill({ done, total }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  const complete = done >= total && total > 0;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${complete ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-500'}`}
    >
      {complete && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M20 6 9 17l-5-5" />
        </svg>
      )}
      {complete ? 'All prepped' : `${done}/${total} prepped`}
      {!complete && total > 0 && <span className="tabular-nums text-gray-400">· {pct}%</span>}
    </span>
  );
}

/**
 * One meal-period section of the prep sheet.
 * @param slot      period name (Breakfast, Lunch, …)
 * @param items     [{ id, name, predicted_qty, avg_qty, confidence }]
 * @param weekday   e.g. "Saturday" (used in the plain-language explanation)
 * @param maxQty    largest quantity in the whole sheet (100% for the demand bars)
 * @param doneSet   Set of item ids marked prepped
 * @param onToggle  (itemId) => void
 */
export default function PrepSlotCard({ slot, items, weekday, maxQty, doneSet, onToggle }) {
  if (!items?.length) return null;
  const total = items.reduce((n, it) => n + (Number(it.predicted_qty) || 0), 0);
  const doneCount = items.filter((it) => doneSet.has(it.id)).length;
  const day = weekday || 'this day';

  return (
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white">
      {/* Section header — name, how many dishes, total to make, prepped progress */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 bg-gray-50/70 px-4 py-3 sm:px-5">
        <div className="flex items-baseline gap-2">
          <h2 className="text-base font-bold text-gray-900">{slot}</h2>
          <span className="text-xs font-medium text-gray-400">
            {items.length} {items.length === 1 ? 'item' : 'items'}
          </span>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-xs text-gray-500">
            make <span className="font-bold tabular-nums text-gray-800">{total}</span> in total
          </span>
          <ProgressPill done={doneCount} total={items.length} />
        </div>
      </header>

      <ul className="divide-y divide-gray-100">
        {items.map((it) => {
          const done = doneSet.has(it.id);
          const conf = CONFIDENCE[it.confidence] || CONFIDENCE.low;
          const usual = Math.max(1, Math.round(Number(it.avg_qty) || 0));
          const barPct = Math.max(6, Math.round(((Number(it.predicted_qty) || 0) / maxQty) * 100));
          return (
            <li key={it.id} className={`flex items-start gap-3 px-4 py-3.5 transition-colors sm:gap-4 sm:px-5 ${done ? 'bg-gray-50/60' : 'hover:bg-gray-50/40'}`}>
              {/* Tick off when prepped */}
              <button
                type="button"
                role="checkbox"
                aria-checked={done}
                aria-label={done ? `Mark ${it.name} not prepped` : `Mark ${it.name} prepped`}
                onClick={() => onToggle(it.id)}
                className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition ${done ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-gray-300 bg-white text-transparent hover:border-emerald-400'}`}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M20 6 9 17l-5-5" />
                </svg>
              </button>

              {/* Name + plain-language "why" + confidence + demand bar */}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className={`text-[15px] font-semibold ${done ? 'text-gray-400 line-through' : 'text-gray-900'}`}>
                    {it.name}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-gray-400">
                    <ConfidenceMark level={it.confidence} />
                    {conf.label}
                  </span>
                </div>
                <p className={`mt-0.5 text-xs ${done ? 'text-gray-300' : 'text-gray-500'}`}>
                  You usually sell about <span className="font-medium tabular-nums">{usual}</span> on {day}s — make {it.predicted_qty} so you have a little extra.
                </p>
                {/* Demand bar — how big this dish is vs the busiest one today */}
                <div className="mt-2 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-gray-100" aria-hidden="true">
                  <div className={`h-full rounded-full ${done ? 'bg-gray-300' : 'bg-orange-400'}`} style={{ width: `${barPct}%` }} />
                </div>
              </div>

              {/* The number the cook reads — big, labelled, unmistakable */}
              <div className="shrink-0 text-right">
                <div className="text-[10px] font-bold uppercase tracking-wider text-gray-400">Make</div>
                <div className={`text-3xl font-black leading-none tabular-nums ${done ? 'text-gray-300' : 'text-gray-900'}`}>
                  {it.predicted_qty}
                </div>
                <div className="text-[11px] font-medium text-gray-400">servings</div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
