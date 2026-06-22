// client/src/pages/owner/spotmap/SpotGrid.jsx
// E7 restructure: spot-only grid with Add spot + Parked action bar.
// No Spot/Counter toggle. No TAKEAWAY/TOKENS lane.
//
// ui-ux-pro-max guidance:
//   - Touch targets min 44px
//   - Spot tiles 84px+ with 7px colour-coded top border
//   - Inline SVG only — no emoji
//   - Add-spot: dashed outline; Parked: solid slate border with badge
//   - Colour key strip: compact, readable

import { statusColor } from './useSpotMapData.js';
import { PlusIcon } from './spotIcons.jsx';

const KEY_STATUSES = ['free', 'preparing', 'ready', 'pending_bill'];

function ParkedBadge({ count }) {
  if (!count) return null;
  return (
    <span className="ml-1.5 inline-flex items-center justify-center min-w-[20px] h-5 px-1 rounded-full bg-amber-400 text-gray-900 text-[11px] font-black leading-none">
      {count}
    </span>
  );
}

/**
 * Props:
 *   tables        TableRow[]
 *   parkedCount   number
 *   onTapSpot     (table) => void
 *   onAddSpot     () => void
 *   onOpenParked  () => void
 */
export default function SpotGrid({ tables, parkedCount = 0, onTapSpot, onAddSpot, onOpenParked, onDeleteSpot }) {
  return (
    <div>
      {/* Colour key */}
      <div className="flex gap-3 flex-wrap items-center bg-white border border-gray-200 rounded-lg px-3 py-2 mb-3 text-xs font-bold">
        <span className="text-gray-500">KEY:</span>
        {KEY_STATUSES.map((s) => {
          const c = statusColor(s);
          return (
            <span key={s} className="flex items-center gap-1">
              <span className="w-3 h-3 rounded-sm" style={{ background: c.dot }} />
              {c.label}
            </span>
          );
        })}
      </div>

      {/* Spot tiles grid — E9: 3 cols on narrow, 4 on sm, 6 on md+ (ui-ux-pro-max §5) */}
      <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2.5 mb-3">
        {tables.map((t) => {
          const c = statusColor(t.status);
          const occupied = t.status && t.status !== 'free';
          return (
            <div key={t.tableId} className="relative">
              <button
                onClick={() => onTapSpot(t)}
                className="w-full text-left rounded-xl bg-white border-2 p-3 min-h-[84px] cursor-pointer transition-opacity active:opacity-80"
                style={{
                  borderColor: '#e5e7eb',
                  borderTopWidth: 7,
                  borderTopColor: c.border,
                  background: c.tint,
                }}
              >
                <div className="flex items-center gap-1.5">
                  <span className="text-[22px] font-black text-gray-900 leading-none">{t.tableNumber}</span>
                  <span
                    className={`text-[9px] font-black px-1.5 py-0.5 rounded leading-none ${
                      t.isAc ? 'bg-sky-100 text-sky-700' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {t.isAc ? 'AC' : 'NON-AC'}
                  </span>
                </div>
                <div className="text-xs font-bold mt-0.5" style={{ color: c.text }}>{c.label.toUpperCase()}</div>
                {occupied && t.runningTotal != null && (
                  <div className="text-xs text-gray-600 mt-0.5">&#8377;{Math.round(Number(t.runningTotal) || 0)}</div>
                )}
                {occupied && t.customerName && (
                  <div className="text-[11px] text-gray-400 truncate">{t.customerName}</div>
                )}
              </button>
              {/* Delete — only for free spots (occupied spots must be settled first) */}
              {!occupied && onDeleteSpot && (
                <button
                  onClick={(e) => { e.stopPropagation(); onDeleteSpot(t); }}
                  aria-label={`Delete spot ${t.tableNumber}`}
                  title="Delete spot"
                  className="absolute top-1 right-1 w-6 h-6 rounded-full bg-white/95 border border-slate-200 text-slate-400 hover:text-red-600 hover:border-red-300 flex items-center justify-center shadow-sm transition-colors"
                >
                  <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                    <path d="M18 6 6 18M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Action bar */}
      <div className="flex gap-2.5">
        <button
          onClick={onAddSpot}
          aria-label="Add spot"
          className="flex-1 flex items-center justify-center gap-2 border-2 border-dashed border-slate-300 rounded-xl py-3 text-sm font-extrabold text-slate-600 bg-white hover:bg-slate-50 transition-colors cursor-pointer min-h-[44px]"
        >
          <PlusIcon className="w-4 h-4" />
          Add spot
        </button>
        <button
          onClick={onOpenParked}
          aria-label="Parked"
          className="flex items-center justify-center gap-1.5 border-2 border-slate-200 rounded-xl px-4 py-3 text-sm font-extrabold text-slate-700 bg-white hover:bg-slate-50 transition-colors cursor-pointer min-h-[44px]"
        >
          Parked
          <ParkedBadge count={parkedCount} />
        </button>
      </div>
    </div>
  );
}
