import { useState } from 'react';
import { resolvePreset } from './periodPresets.js';

const PRESETS = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
];

function CalendarIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

export default function PeriodSwitch({ value, onChange, todayYmd }) {
  const isCustom = value?.preset === 'custom';
  const [cFrom, setCFrom] = useState(isCustom ? value.from : '');
  const [cTo, setCTo] = useState(isCustom ? value.to : '');

  const pick = (id) => onChange({ preset: id, ...resolvePreset(id, todayYmd) });

  const applyCustom = (f, t) => {
    if (!f || !t) return;
    const [lo, hi] = f <= t ? [f, t] : [t, f]; // tolerate reversed picks
    onChange({ preset: 'custom', from: lo, to: hi, granularity: lo === hi ? 'day' : 'range' });
  };

  const dateInput = 'rounded-lg border border-gray-200 bg-white px-2.5 text-[13px] text-gray-700 outline-none focus-visible:ring-2 focus-visible:ring-gray-900/30';

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl bg-gray-100 p-1.5">
      {PRESETS.map((p) => {
        const on = value?.preset === p.id;
        return (
          <button
            key={p.id}
            type="button"
            onClick={() => pick(p.id)}
            aria-pressed={on}
            style={{ minHeight: 44 }}
            className={`rounded-xl px-4 text-[13px] font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-gray-900/40 ${
              on ? 'bg-gray-900 text-white shadow-sm' : 'text-gray-600 hover:bg-white hover:text-gray-900'
            }`}
          >
            {p.label}
          </button>
        );
      })}

      {/* Custom range: From → To */}
      <div
        style={{ minHeight: 44 }}
        className={`ml-auto flex items-center gap-1.5 rounded-xl border px-2.5 ${isCustom ? 'border-gray-900 bg-white' : 'border-gray-200 bg-white'}`}
      >
        <span className={isCustom ? 'text-gray-900' : 'text-gray-400'}><CalendarIcon /></span>
        <input
          type="date"
          className={dateInput}
          value={cFrom}
          max={cTo || undefined}
          onChange={(e) => { setCFrom(e.target.value); applyCustom(e.target.value, cTo); }}
          aria-label="Start date"
        />
        <span className="text-gray-400">→</span>
        <input
          type="date"
          className={dateInput}
          value={cTo}
          min={cFrom || undefined}
          onChange={(e) => { setCTo(e.target.value); applyCustom(cFrom, e.target.value); }}
          aria-label="End date"
        />
      </div>
    </div>
  );
}
