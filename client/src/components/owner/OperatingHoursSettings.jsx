import { useState } from 'react';
import Button from '../ui/Button.jsx';

const DAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function buildDefaultRows() {
  return DAYS.map((_, i) => ({
    dayOfWeek: i,
    opens: '09:00',
    closes: '22:00',
    closed: false,
  }));
}

function seedRows(operatingHours) {
  if (!Array.isArray(operatingHours) || operatingHours.length === 0) {
    return buildDefaultRows();
  }
  // Build a full 7-row array, filling gaps from operatingHours by dayOfWeek
  const byDay = {};
  operatingHours.forEach((entry) => {
    if (entry.dayOfWeek >= 0 && entry.dayOfWeek <= 6) {
      byDay[entry.dayOfWeek] = entry;
    }
  });
  return DAYS.map((_, i) => ({
    dayOfWeek: i,
    opens: byDay[i]?.opens ?? '09:00',
    closes: byDay[i]?.closes ?? '22:00',
    closed: byDay[i]?.closed ?? false,
  }));
}

export default function OperatingHoursSettings({ settings, onSave }) {
  const [rows, setRows] = useState(() => seedRows(settings?.operatingHours));
  const [businessDayStart, setBusinessDayStart] = useState(
    settings?.businessDayStart ?? '00:00'
  );
  const [saving, setSaving] = useState(false);

  function updateRow(dayIndex, field, value) {
    setRows((prev) =>
      prev.map((row) =>
        row.dayOfWeek === dayIndex ? { ...row, [field]: value } : row
      )
    );
  }

  function copyMondayToAll() {
    const monday = rows.find((r) => r.dayOfWeek === 1);
    if (!monday) return;
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        opens: monday.opens,
        closes: monday.closes,
        closed: monday.closed,
      }))
    );
  }

  async function handleSave() {
    setSaving(true);
    try {
      await onSave({ operatingHours: rows, businessDayStart });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      {/* Per-day rows */}
      <div className="space-y-2 mb-4">
        {rows.map((row) => {
          const day = DAYS[row.dayOfWeek];
          return (
            <div
              key={row.dayOfWeek}
              className={`flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3 ${
                row.closed
                  ? 'border-gray-200 bg-gray-50'
                  : 'border-gray-200 bg-white'
              }`}
            >
              {/* Day label */}
              <span
                className={`w-24 shrink-0 text-sm font-medium ${
                  row.closed ? 'text-gray-400' : 'text-gray-800'
                }`}
              >
                {day}
              </span>

              {/* Open time */}
              <div className="flex flex-col gap-0.5">
                <label
                  htmlFor={`opens-${row.dayOfWeek}`}
                  className="text-xs text-gray-500"
                >
                  Opens at
                </label>
                <input
                  id={`opens-${row.dayOfWeek}`}
                  type="time"
                  value={row.opens}
                  disabled={row.closed}
                  onChange={(e) =>
                    updateRow(row.dayOfWeek, 'opens', e.target.value)
                  }
                  className="rounded border border-gray-200 px-2 py-1 text-sm disabled:bg-gray-100 disabled:text-gray-400 focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-200"
                />
              </div>

              {/* Close time */}
              <div className="flex flex-col gap-0.5">
                <label
                  htmlFor={`closes-${row.dayOfWeek}`}
                  className="text-xs text-gray-500"
                >
                  Closes at
                </label>
                <input
                  id={`closes-${row.dayOfWeek}`}
                  type="time"
                  value={row.closes}
                  disabled={row.closed}
                  onChange={(e) =>
                    updateRow(row.dayOfWeek, 'closes', e.target.value)
                  }
                  className="rounded border border-gray-200 px-2 py-1 text-sm disabled:bg-gray-100 disabled:text-gray-400 focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-200"
                />
              </div>

              {/* Closed toggle */}
              <label
                htmlFor={`closed-${row.dayOfWeek}`}
                className="ml-auto flex cursor-pointer items-center gap-2 select-none"
              >
                <input
                  id={`closed-${row.dayOfWeek}`}
                  type="checkbox"
                  checked={row.closed}
                  onChange={(e) =>
                    updateRow(row.dayOfWeek, 'closed', e.target.checked)
                  }
                  className="h-4 w-4 rounded border-gray-300 accent-primary-500"
                  aria-label={`Closed ${day}`}
                />
                <span className="text-sm text-gray-600">Closed</span>
              </label>
            </div>
          );
        })}
      </div>

      {/* Help text for cross-midnight shifts */}
      <p className="mb-4 text-xs text-gray-500">
        Close before open means the shift runs past midnight (e.g. 5:00 PM to 2:00 AM).
      </p>

      {/* Copy Monday to all */}
      <div className="mb-6">
        <button
          type="button"
          onClick={copyMondayToAll}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm font-medium text-gray-700 transition-colors duration-150 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-primary-200"
        >
          {/* Calendar copy icon */}
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 20 20"
            fill="currentColor"
            className="h-4 w-4 text-gray-500"
            aria-hidden="true"
          >
            <path
              fillRule="evenodd"
              d="M5.75 2a.75.75 0 01.75.75V4h7V2.75a.75.75 0 011.5 0V4h.25A2.75 2.75 0 0118 6.75v8.5A2.75 2.75 0 0115.25 18H4.75A2.75 2.75 0 012 15.25v-8.5A2.75 2.75 0 014.75 4H5V2.75A.75.75 0 015.75 2zm-1 5.5c-.69 0-1.25.56-1.25 1.25v6.5c0 .69.56 1.25 1.25 1.25h10.5c.69 0 1.25-.56 1.25-1.25v-6.5c0-.69-.56-1.25-1.25-1.25H4.75z"
              clipRule="evenodd"
            />
          </svg>
          Copy Monday to all days
        </button>
      </div>

      {/* Business day start */}
      <div className="mb-6 rounded-lg border border-gray-200 bg-gray-50 p-4">
        <div className="mb-2 flex flex-col gap-0.5">
          <label
            htmlFor="business-day-start"
            className="text-sm font-medium text-gray-700"
          >
            Business day starts at
          </label>
          <input
            id="business-day-start"
            type="time"
            value={businessDayStart}
            onChange={(e) => setBusinessDayStart(e.target.value)}
            className="mt-1 w-32 rounded border border-gray-200 px-2 py-1.5 text-sm focus:border-primary-400 focus:outline-none focus:ring-1 focus:ring-primary-200"
          />
        </div>
        <p className="text-xs text-gray-500 leading-relaxed">
          Reports group a night that runs past midnight into one day. Leave{' '}
          <span className="font-mono">00:00</span> for normal calendar days; set
          to just after you close (e.g.{' '}
          <span className="font-mono">05:00</span>) for late-night venues.
        </p>
      </div>

      <Button onClick={handleSave} disabled={saving} loading={saving}>
        Save operating hours
      </Button>
    </div>
  );
}
