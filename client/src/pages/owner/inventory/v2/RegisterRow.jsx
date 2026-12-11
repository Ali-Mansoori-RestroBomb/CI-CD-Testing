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
  green: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  amber: 'border-amber-200 bg-amber-50 text-amber-800',
  red: 'border-red-200 bg-red-50 text-red-700',
};

/** The left edge carries the row's state, so a shelf full of rows reads at a glance. */
const EDGE_STYLE = {
  green: 'before:bg-emerald-400',
  amber: 'before:bg-amber-400',
  red: 'before:bg-red-400',
};

/** Long enough that "4.2" is one save, short enough to feel immediate. */
const SAVE_DEBOUNCE_MS = 600;

/**
 * One ingredient on the register.
 *
 * The row is one line: name, then (after a count) what it should have been
 * and the band, then the Count box. BEFORE a count it is a question (name and
 * an empty box); AFTER a count it is an answer (what it should have been, how
 * far off it landed, and — only when that matters — a reason to give).
 * Nothing appears or disappears that the operator did not cause, which is
 * what makes a list of fifteen of these scannable while walking a walk-in.
 *
 * The expected figure is HIDDEN until a count is saved. This is a blind count,
 * the standard control for stocktaking: an operator shown "should be 4.5 kg"
 * beside an empty box is being handed the answer, and the count stops measuring
 * the shelf and starts measuring the screen — which quietly destroys the only
 * number this register exists to produce. Reveal keys off the SAVED
 * `row.counted`, not the local input, so the comparison arrives after the count
 * is committed rather than while it is still being typed.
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
 *
 * `readOnly` (derived from `status === 'submitted'` by the parent) disables
 * both controls once the register is closed — a closed register still let an
 * operator type into it, debouncing a PATCH that could only ever 400 against
 * the server's own `status === 'submitted'` guard (Finding 10, whole-slice
 * review).
 */
export default function RegisterRow({ row, onSave, readOnly = false, onEnter }) {
  const [counted, setCounted] = useState(row.counted ?? '');
  const [saved, setSaved] = useState(false);
  const timer = useRef(null);
  const savedTimer = useRef(null);
  // Not state: reading it doesn't need a re-render, only the sync effect
  // below and the debounce timeout need to see the current value.
  const focused = useRef(false);

  // Keep in step when the parent reloads the register (after a submit or
  // reopen) — but NOT while the operator currently has the field focused.
  // Typing "4.2" pauses for longer than the debounce (a slow network, a
  // thinking pause) and the FIRST save's response lands mid-pause, echoing
  // back "4" — that reload used to snap the box back to "4", eating however
  // much had been typed since (Finding 11, whole-slice review). Skipping the
  // sync while focused leaves in-progress typing alone; blurring re-arms it,
  // and the next prop change (the eventual real save, or a submit/reopen
  // reload) syncs normally.
  useEffect(() => {
    if (focused.current) return;
    setCounted(row.counted ?? '');
  }, [row.counted]);

  // The typed value still waiting on the debounce, or null when nothing is.
  // Refs, not state, so the unmount cleanup sees the latest of both.
  const pending = useRef(null);
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;

  /**
   * Send the pending count NOW instead of waiting out the debounce. Called on
   * Enter and on unmount (I4, final review): filters, search and jump-to-reason
   * unmount rows, and a cleanup that merely cancelled the timer dropped
   * whatever was typed in the last 600 ms. `mark` is false on unmount — there
   * is no component left to show the tick on.
   */
  function flush({ mark = true } = {}) {
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    if (pending.current === null) return;
    const next = pending.current;
    pending.current = null;
    // An empty box means "not counted", which is not the same fact as a
    // count of zero — the server stores null for one and 0 for the other.
    onSaveRef.current?.({ ingredientId: row.ingredientId, counted: next === '' ? null : Number(next) });
    if (!mark) return;
    // The save is silent otherwise, and a silent save on a screen you fill
    // in fifteen times is a screen people re-check instead of trusting.
    setSaved(true);
    if (savedTimer.current) clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setSaved(false), 2000);
  }
  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(() => () => {
    flushRef.current({ mark: false });
    if (savedTimer.current) clearTimeout(savedTimer.current);
  }, []);

  function onCountChange(e) {
    const next = e.target.value;
    setCounted(next);
    setSaved(false);
    pending.current = next;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(), SAVE_DEBOUNCE_MS);
  }

  const isCounted = row.counted !== null && row.counted !== undefined;
  const showReason = row.band === 'amber' || row.band === 'red';
  const reasonMissing = showReason && !row.varianceReason;

  return (
    <li
      data-testid={`register-row-${row.ingredientId}`}
      data-counted={isCounted ? 'yes' : 'no'}
      data-reason-missing={reasonMissing ? 'yes' : 'no'}
      className={`relative overflow-hidden rounded-xl border bg-white before:absolute before:inset-y-0 before:left-0 before:w-1 before:content-[''] ${
        reasonMissing ? 'border-amber-300' : 'border-slate-200'
      } ${isCounted ? EDGE_STYLE[row.band] || 'before:bg-slate-300' : 'before:bg-slate-200'}`}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 pl-3 pr-2">
        <div className="min-w-0 flex-1 basis-32">
          <p className="line-clamp-2 break-words text-sm font-semibold text-slate-900" title={row.name}>{row.name}</p>
          {isCounted && (
            <p data-testid={`expected-${row.ingredientId}`} className="text-xs text-slate-500">
              should be {fmt(row.expected)} {row.unit}
            </p>
          )}
        </div>

        {isCounted && row.band && (
          <span
            data-testid={`band-${row.ingredientId}`}
            data-band={row.band}
            className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold tabular-nums ${BAND_STYLE[row.band]}`}
          >
            {row.variancePercent === null
              ? `${fmt(row.variance)} ${row.unit}`
              : `${row.variancePercent > 0 ? '+' : ''}${fmt(row.variancePercent)}%`}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-1.5">
          <label className="sr-only" htmlFor={`counted-${row.ingredientId}`}>Counted {row.name}</label>
          <div className="flex items-center rounded-lg border border-slate-200 focus-within:border-slate-400">
            <input
              id={`counted-${row.ingredientId}`}
              type="number"
              inputMode="decimal"
              enterKeyHint="next"
              step="any"
              placeholder="Count"
              value={counted}
              onChange={onCountChange}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); flush(); onEnter?.(row.ingredientId); } }}
              onFocus={() => { focused.current = true; }}
              onBlur={() => { focused.current = false; }}
              disabled={readOnly}
              className="min-h-[44px] w-20 rounded-l-lg bg-transparent px-2.5 text-base tabular-nums outline-none disabled:text-slate-400"
            />
            <span className="pr-2.5 text-xs text-slate-500">{row.unit}</span>
          </div>
          <span className="w-4" aria-live="polite">
            {saved && (
              <svg data-testid={`saved-${row.ingredientId}`} width="14" height="14" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" className="text-emerald-600" aria-label="Saved">
                <path d="M2.5 6.5 5 9l4.5-5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            )}
          </span>
        </div>

        {showReason && (
          <div className="basis-full">
            {row.varianceReason === 'not_explained' ? (
              <p className="text-xs font-medium text-red-700">Not explained</p>
            ) : (
              <>
                <label className="block text-xs font-medium text-slate-700" htmlFor={`reason-${row.ingredientId}`}>
                  {reasonMissing ? 'Needs a reason before you can close the day' : 'Reason'}
                </label>
                <select
                  id={`reason-${row.ingredientId}`}
                  value={row.varianceReason || ''}
                  onChange={(e) => onSave?.({ ingredientId: row.ingredientId, varianceReason: e.target.value })}
                  disabled={readOnly}
                  className={`mt-1 min-h-[44px] w-full rounded-lg border px-2 text-sm disabled:bg-slate-50 disabled:text-slate-400 ${
                    reasonMissing ? 'border-amber-300 bg-amber-50' : 'border-slate-200'
                  }`}
                >
                  <option value="">Pick a reason</option>
                  {VARIANCE_REASONS.map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
