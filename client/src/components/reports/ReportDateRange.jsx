import { useState } from 'react';

const PRESETS = [
  { key: 'today', label: 'Today' },
  { key: 'yesterday', label: 'Yesterday' },
  { key: 'this_week', label: 'This week' },
  { key: 'this_month', label: 'This month' },
  { key: 'last_7', label: 'Last 7 days' },
  { key: 'last_30', label: 'Last 30 days' },
];

/**
 * Preset + custom date-range control for report pages. Emits either
 * { preset } (preset button) or { from, to } (custom Apply) via onChange.
 */
export default function ReportDateRange({ value, onChange }) {
  const [custom, setCustom] = useState({ from: value?.from || '', to: value?.to || '' });
  const activePreset = value?.preset || null;
  const applyCustom = () => { if (custom.from && custom.to) onChange({ from: custom.from, to: custom.to }); };
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {PRESETS.map((p) => (
        <button
          key={p.key}
          type="button"
          onClick={() => onChange({ preset: p.key })}
          className={`rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors ${
            activePreset === p.key
              ? 'border-primary-600 bg-primary-50 text-primary-700'
              : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'
          }`}
        >
          {p.label}
        </button>
      ))}
      <span className="mx-1 h-5 w-px bg-gray-200" />
      <input
        type="date"
        aria-label="From date"
        value={custom.from}
        onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))}
        className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-800"
      />
      <span className="text-sm text-gray-400">to</span>
      <input
        type="date"
        aria-label="To date"
        value={custom.to}
        onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))}
        className="rounded-lg border border-gray-200 px-2 py-1.5 text-sm text-gray-800"
      />
      <button
        type="button"
        onClick={applyCustom}
        disabled={!custom.from || !custom.to}
        className="rounded-lg bg-gray-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
      >
        Apply
      </button>
    </div>
  );
}
