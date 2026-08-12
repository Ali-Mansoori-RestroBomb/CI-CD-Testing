import { useId } from 'react';

/**
 * Free-form recurrence editor for one Ops task — the four `RECURRENCE_KINDS`
 * the engine understands (server/src/services/opsRecurrence.service.js),
 * offered as plain choices rather than a cron box (task-8 brief, Step 3).
 *
 * Fully controlled: every change calls `onChange` with the WHOLE recurrence
 * object (never a partial patch), so the parent — OpsBuilder, which replaces
 * a task's `recurrence` wholesale on save just like the server replaces the
 * task array wholesale — never has to merge fields it didn't touch.
 */

const KIND_OPTIONS = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'Every week' },
  { value: 'monthly', label: 'Every month' },
  { value: 'interval', label: 'Every N days' },
];

// Mon-first display order; values are JS's own Date#getUTCDay() numbering
// (Sun=0..Sat=6), which is what opsRecurrence.service.js's appliesOn() reads
// daysOfWeek against — reusing that numbering here means no translation layer
// between what the owner picks and what the engine checks.
const WEEKDAYS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

const MONTH_DAYS = Array.from({ length: 31 }, (_, i) => i + 1);

const fieldClass =
  'mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';

export default function RecurrenceEditor({ value, onChange }) {
  const kindId = useId();
  const intervalId = useId();
  const startId = useId();

  const kind = value?.kind || 'daily';
  const daysOfWeek = Array.isArray(value?.daysOfWeek) ? value.daysOfWeek : [];
  const daysOfMonth = Array.isArray(value?.daysOfMonth) ? value.daysOfMonth : [];
  const everyNDays = value?.everyNDays ?? '';
  const startDate = value?.startDate ?? '';

  // Always emits the FULL object — spreading the incoming `value` first means
  // a field this render never touches (e.g. a stale `daysOfMonth` left over
  // from a previous `kind`) still round-trips rather than being dropped.
  const emit = (patch) => onChange({ ...value, ...patch });

  const toggleWeekday = (d) => {
    const next = new Set(daysOfWeek);
    if (next.has(d)) next.delete(d); else next.add(d);
    emit({ daysOfWeek: [...next].sort((a, b) => a - b) });
  };

  const toggleMonthDay = (d) => {
    const next = new Set(daysOfMonth);
    if (next.has(d)) next.delete(d); else next.add(d);
    emit({ daysOfMonth: [...next].sort((a, b) => a - b) });
  };

  const hasLateMonthDay = daysOfMonth.some((d) => d > 28);

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={kindId} className="block text-xs font-medium text-gray-600">
          Repeats
        </label>
        <select
          id={kindId}
          value={kind}
          onChange={(e) => emit({ kind: e.target.value })}
          className={fieldClass}
        >
          {KIND_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      </div>

      {kind === 'weekly' && (
        <div>
          <span className="block text-xs font-medium text-gray-600">On these days</span>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {WEEKDAYS.map((d) => (
              <button
                key={d.value}
                type="button"
                aria-pressed={daysOfWeek.includes(d.value)}
                onClick={() => toggleWeekday(d.value)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                  daysOfWeek.includes(d.value)
                    ? 'bg-primary-600 text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {kind === 'monthly' && (
        <div>
          <span className="block text-xs font-medium text-gray-600">On these dates</span>
          <div className="mt-1 grid grid-cols-7 gap-1.5">
            {MONTH_DAYS.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={daysOfMonth.includes(d)}
                onClick={() => toggleMonthDay(d)}
                className={`rounded-lg py-1.5 text-xs font-semibold tabular-nums transition ${
                  daysOfMonth.includes(d)
                    ? 'bg-primary-600 text-white'
                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
          {/* The engine does not clamp (opsRecurrence.service.js's appliesOn):
              a task on the 31st simply does not occur in September rather than
              sliding to the 30th. Silent in the engine is a surprise in
              February, so the builder says so up front. */}
          {hasLateMonthDay && (
            <p className="mt-2 text-xs font-medium text-amber-700">
              Dates after the 28th are skipped in months that are shorter.
            </p>
          )}
        </div>
      )}

      {kind === 'interval' && (
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={intervalId} className="block text-xs font-medium text-gray-600">
              Every how many days
            </label>
            <input
              id={intervalId}
              type="number"
              min={1}
              step={1}
              value={everyNDays}
              onChange={(e) => emit({ everyNDays: e.target.value === '' ? '' : Number(e.target.value) })}
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor={startId} className="block text-xs font-medium text-gray-600">
              Starting
            </label>
            <input
              id={startId}
              type="date"
              value={startDate}
              onChange={(e) => emit({ startDate: e.target.value })}
              className={fieldClass}
            />
          </div>
        </div>
      )}
    </div>
  );
}
