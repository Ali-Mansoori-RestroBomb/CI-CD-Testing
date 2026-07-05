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

export default function PeriodSwitch({ value, onChange }) {
  const pick = (id) => onChange({ preset: id, ...resolvePreset(id) });
  const pickDate = (dateStr) => { if (dateStr) onChange({ preset: 'custom', from: dateStr, to: dateStr, granularity: 'day' }); };
  return (
    <div className="mb-4 flex flex-wrap items-center gap-1.5 rounded-2xl bg-gray-100 p-1.5">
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
      <label
        style={{ minHeight: 44 }}
        className={`ml-auto flex cursor-pointer items-center gap-2 rounded-xl border px-3 text-[13px] font-semibold transition ${
          value?.preset === 'custom' ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-200 bg-white text-gray-600 hover:border-gray-300'
        }`}
      >
        <CalendarIcon />
        <input
          type="date"
          className="w-[7.5rem] bg-transparent text-[13px] outline-none"
          value={value?.preset === 'custom' ? value.from : ''}
          onChange={(e) => pickDate(e.target.value)}
          aria-label="Pick a date"
        />
      </label>
    </div>
  );
}
