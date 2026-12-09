import { ACTION_PRESETS } from '../../pages/owner/ordersFilters.js';

/**
 * "Needs you now" chips — one tap filters the list to that action bucket.
 * @param counts   summary.countsByAction ({ needs_approval, in_kitchen, ... })
 * @param active   the currently-active preset key (or null)
 * @param onSelect (presetKey) => void — toggles the preset
 * @param wrapClassName override for the row container (mobile passes a no-wrap scroll variant)
 */
export default function OrdersActionBar({ counts, active, onSelect, wrapClassName = 'flex flex-wrap gap-2' }) {
  return (
    <div className={wrapClassName}>
      {ACTION_PRESETS.map((p) => {
        const n = counts?.[p.key] ?? 0;
        const isActive = active === p.key;
        const attention = p.danger && n > 0 && !isActive; // draw the eye to approvals
        return (
          <button
            key={p.key}
            type="button"
            aria-pressed={isActive}
            onClick={() => onSelect(p.key)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] font-semibold transition ${
              isActive
                ? 'bg-gray-900 text-white'
                : attention
                  ? 'bg-rose-50 text-rose-600 ring-1 ring-rose-200 hover:bg-rose-100'
                  : 'bg-black/[0.04] text-gray-600 hover:bg-black/[0.06]'
            }`}
          >
            {p.label}
            <span
              className={`rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums ${
                isActive ? 'bg-white/20 text-white' : attention ? 'bg-rose-600 text-white' : 'bg-black/[0.06] text-gray-500'
              }`}
            >
              {n}
            </span>
          </button>
        );
      })}
    </div>
  );
}
