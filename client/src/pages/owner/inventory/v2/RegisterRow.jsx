import { useEffect, useRef, useState } from 'react';
import { fmt } from './format.js';

/**
 * The register's own reason vocabulary — spec §2 freezes these words, and they
 * are NOT the Log-waste list. Verified against `server/src/models/v2/DailyStock.js`
 * (VARIANCE_REASONS) and the legacy `server/src/models/DailyStock.js` enum.
 */
const VARIANCE_REASONS = [
  ['wastage', 'Wastage'],
  ['theft', 'Theft'],
  ['spillage', 'Spillage'],
  ['measurement_error', 'Measurement error'],
  ['unrecorded_usage', 'Unrecorded usage'],
  ['received_unlogged', 'Received unlogged'],
  ['other', 'Other'],
];

const BAND_STYLE = {
  green: 'border-slate-200 bg-slate-50 text-slate-600',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  red: 'border-red-200 bg-red-50 text-red-700',
};

/** Long enough that "4.2" is one save, short enough to feel immediate. */
const SAVE_DEBOUNCE_MS = 600;

/**
 * One ingredient on the register.
 *
 * The reason control appears ONLY on amber and red — spec §4.1. Legacy demanded
 * a reason past a 0.01 absolute tolerance, which on a kg item meant explaining
 * ten grams every day on every line, and is the single largest reason that
 * screen went unused. A green row must show no reason control at all: an
 * optional field that is usually irrelevant still reads as work.
 *
 * The band is rendered exactly as the server sent it. The 3/5 thresholds live
 * in `server/src/services/v2/variance.js`; recomputing them here would drift the
 * moment either side changed.
 */
export default function RegisterRow({ row, onSave }) {
  const [counted, setCounted] = useState(row.counted ?? '');
  const timer = useRef(null);

  // Keep in step when the parent reloads the register (after a submit or reopen).
  useEffect(() => { setCounted(row.counted ?? ''); }, [row.counted]);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  function onCountChange(e) {
    const next = e.target.value;
    setCounted(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      // An empty box means "not counted", which is not the same fact as a
      // count of zero — the server stores null for one and 0 for the other.
      onSave?.({ ingredientId: row.ingredientId, counted: next === '' ? null : Number(next) });
    }, SAVE_DEBOUNCE_MS);
  }

  const showReason = row.band === 'amber' || row.band === 'red';

  return (
    <li className="rounded-lg border border-slate-200 bg-white px-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-slate-900">{row.name}</span>
          <span
            data-testid={`expected-${row.ingredientId}`}
            className="mt-0.5 block text-xs text-slate-500"
          >
            should be {fmt(row.expected)} {row.unit}
          </span>
        </span>

        {row.band && (
          <span
            data-testid={`band-${row.ingredientId}`}
            data-band={row.band}
            className={`shrink-0 rounded border px-2 py-0.5 text-xs font-medium ${BAND_STYLE[row.band]}`}
          >
            {row.variancePercent === null
              ? `${fmt(row.variance)} ${row.unit}`
              : `${row.variancePercent > 0 ? '+' : ''}${fmt(row.variancePercent)}%`}
          </span>
        )}
      </div>

      <div className="mt-2 flex items-center gap-2">
        <label className="text-xs text-slate-600" htmlFor={`counted-${row.ingredientId}`}>Counted</label>
        <input
          id={`counted-${row.ingredientId}`}
          type="number"
          inputMode="decimal"
          step="any"
          value={counted}
          onChange={onCountChange}
          className="min-h-[44px] w-28 rounded-lg border border-slate-200 px-2 text-base outline-none focus:border-slate-400"
        />
        <span className="text-xs text-slate-500">{row.unit}</span>
      </div>

      {showReason && (
        <div className="mt-2">
          <label className="block text-xs text-slate-600" htmlFor={`reason-${row.ingredientId}`}>Reason</label>
          <select
            id={`reason-${row.ingredientId}`}
            value={row.varianceReason || ''}
            onChange={(e) => onSave?.({ ingredientId: row.ingredientId, varianceReason: e.target.value })}
            className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-2 text-sm"
          >
            <option value="">Pick a reason</option>
            {VARIANCE_REASONS.map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
      )}
    </li>
  );
}
