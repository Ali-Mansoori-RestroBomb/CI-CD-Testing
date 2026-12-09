import { useState, useRef, useEffect } from 'react';
import {
  presetToSelection, stepSelection, labelForRange, diffDaysInclusive, PRESETS,
} from '../../../utils/reportDates.js';

// Client-side guard — must match MAX_RANGE_DAYS in server todayReport.controller.js
const MAX_RANGE_DAYS = 92;

/**
 * Compact date control for the Today's report card.
 * `‹ ›` step the selection (anchored on the server-resolved `resolved` window);
 * the popover offers presets, a single-day pick, and a custom range.
 */
export default function ReportDatePicker({ value, resolved, today, onChange }) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rangeErr, setRangeErr] = useState('');
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e) => { if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false); };
    const onEsc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => { document.removeEventListener('mousedown', onDoc); document.removeEventListener('keydown', onEsc); };
  }, [open]);

  useEffect(() => {
    if (open) { setFrom(''); setTo(''); setRangeErr(''); }
  }, [open]);

  const canStep = !!resolved && !!today;
  const forwardDisabled = !canStep || resolved.to >= today;

  const step = (dir) => {
    if (!canStep) return;
    const next = stepSelection(value, resolved, today, dir);
    if (next) onChange(next);
  };

  const pickPreset = (preset) => { onChange(presetToSelection(preset)); setOpen(false); };

  const pickDay = (e) => {
    const d = e.target.value;
    if (!d) return;
    onChange({ kind: 'day', date: d, unit: 'day', label: labelForRange(d, d) });
    setOpen(false);
  };

  const applyRange = () => {
    setRangeErr('');
    if (!from || !to) { setRangeErr('Pick both dates'); return; }
    if (from > to) { setRangeErr('From must be on or before To'); return; }
    if (diffDaysInclusive(from, to) > MAX_RANGE_DAYS) { setRangeErr(`Max ${MAX_RANGE_DAYS} days`); return; }
    onChange({ kind: 'range', from, to, unit: 'custom', label: labelForRange(from, to) });
    setOpen(false);
  };

  const activePreset = value?.kind === 'preset' ? value.preset : null;

  return (
    <div ref={rootRef} className="relative inline-flex items-center gap-1">
      <button
        type="button" aria-label="Previous period" disabled={!canStep}
        onClick={() => step(-1)}
        className="rounded-lg border border-gray-200 px-2 py-1 text-gray-600 hover:bg-gray-50 disabled:opacity-40 max-md:min-h-[40px] max-md:min-w-[40px] max-md:px-3"
      >
        &lsaquo;
      </button>

      <button
        type="button" onClick={() => setOpen((o) => !o)}
        aria-haspopup="dialog" aria-expanded={open}
        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1 text-sm font-medium text-gray-800 hover:bg-gray-50 max-md:min-h-[40px]"
      >
        <span>{value?.label || 'Today'}</span>
        <span className="text-gray-400" aria-hidden>&#9662;</span>
      </button>

      <button
        type="button" aria-label="Next period" disabled={forwardDisabled}
        onClick={() => step(1)}
        className="rounded-lg border border-gray-200 px-2 py-1 text-gray-600 hover:bg-gray-50 disabled:opacity-40 max-md:min-h-[40px] max-md:min-w-[40px] max-md:px-3"
      >
        &rsaquo;
      </button>

      {open && (
        <div role="dialog" aria-label="Date picker" className="absolute right-0 top-full mt-2 z-30 w-72 max-w-[calc(100vw-2rem)] max-h-[75vh] overflow-y-auto rounded-xl border border-gray-200 bg-white p-3 shadow-xl">
          <ul className="space-y-1">
            {PRESETS.map((p) => (
              <li key={p}>
                <button
                  type="button" onClick={() => pickPreset(p)}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-gray-50 ${activePreset === p ? 'font-semibold text-orange-600' : 'text-gray-700'}`}
                >
                  <span>{presetToSelection(p).label}</span>
                  {activePreset === p && <span aria-hidden>&#9679;</span>}
                </button>
              </li>
            ))}
          </ul>

          <div className="my-2 border-t border-gray-100" />

          <label className="block text-xs font-medium text-gray-500">
            Pick a day
            <input
              type="date" max={today || undefined} onChange={pickDay}
              className="mt-1 w-full rounded-lg border border-gray-200 px-2 py-1 text-sm"
            />
          </label>

          <div className="my-2 border-t border-gray-100" />

          <label className="block text-xs font-medium text-gray-500">Custom range</label>
          <div className="mt-1 flex items-center gap-1">
            <input type="date" max={today || undefined} value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From" className="w-full rounded-lg border border-gray-200 px-2 py-1 text-sm" />
            <span className="text-gray-400" aria-hidden>&rarr;</span>
            <input type="date" max={today || undefined} value={to} onChange={(e) => setTo(e.target.value)} aria-label="To" className="w-full rounded-lg border border-gray-200 px-2 py-1 text-sm" />
          </div>
          {rangeErr && <p className="mt-1 text-xs text-rose-600">{rangeErr}</p>}
          <button
            type="button" onClick={applyRange}
            className="mt-2 w-full rounded-lg bg-orange-600 px-2 py-1.5 text-sm font-medium text-white hover:bg-orange-700"
          >
            Go
          </button>
        </div>
      )}
    </div>
  );
}
