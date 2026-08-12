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
 *
 * TWO CORRECTNESS RULES (task-8 review round 2, Important 1 + 2), both
 * verified against the real `appliesOn` in opsRecurrence.service.js rather
 * than by inspection:
 *
 * 1. A shape that can never fire must not be easy to reach silently.
 *    `appliesOn` returns `false` forever for `weekly`/no days, `monthly`/no
 *    dates, `interval` with `everyNDays < 1` (0, negative, or unset), and
 *    `interval` with no `startDate` — and every one of those passes Mongoose
 *    validation, so Save would say "Saved." for a task that then simply never
 *    shows up on Today with nothing explaining why. `handleKindChange` below
 *    picks a fireable default the moment a kind is chosen (today's weekday,
 *    today's date-of-month, `everyNDays: 1` + today as the start), and
 *    `unfireableWarning` catches every one of those shapes if the owner edits
 *    back into one — "impossible to miss" was chosen over "impossible to
 *    save" so this component doesn't have to grow save-blocking state that
 *    only OpsBuilder can act on.
 *
 * 2. A field that stops being shown must stop being live. `appliesOn` reads
 *    `startDate` on EVERY kind, not just `interval` (opsRecurrence.service.js:
 *    "A startDate holds the task back on every kind, not just interval") —
 *    but the Starting field only ever renders under `interval`. Before this
 *    fix, switching Repeats away from `interval` left a stale `startDate`
 *    (and `everyNDays`, `daysOfWeek`, `daysOfMonth`) in the emitted object
 *    (the generic `emit` spreads the old `value`), silently holding back a
 *    plain daily/weekly/monthly task with no visible field to explain or
 *    clear it. `handleKindChange` emits ONLY the fields the new kind actually
 *    uses — never spreads the previous `value` — so switching kind always
 *    starts clean.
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

// Browser-local 'YYYY-MM-DD', same convention as OpsPage.jsx's `todayYmd` —
// a self-contained copy rather than an import, so this component stays a
// standalone, dependency-free controlled input (matches how it already
// duplicates the weekday numbering comment rather than importing the server
// file).
const todayYmd = () => new Date().toLocaleDateString('en-CA');

/**
 * Is the CURRENT shape unfireable, or does it warrant the (unrelated but
 * also real) short-month notice? One warning slot, one message at a time —
 * mirrors the single `hasLateMonthDay` message this replaces, just widened
 * to the five other shapes `appliesOn` also always refuses.
 */
function unfireableWarning(kind, daysOfWeek, daysOfMonth, everyNDays, startDate) {
  if (kind === 'weekly' && daysOfWeek.length === 0) {
    return 'Pick at least one day, or this task will never appear.';
  }
  if (kind === 'monthly') {
    if (daysOfMonth.length === 0) return 'Pick at least one date, or this task will never appear.';
    // The engine does not clamp (opsRecurrence.service.js's appliesOn): a
    // task on the 31st simply does not occur in September rather than
    // sliding to the 30th. Silent in the engine is a surprise in February,
    // so the builder says so up front.
    if (daysOfMonth.some((d) => d > 28)) {
      return 'Dates after the 28th are skipped in months that are shorter.';
    }
  }
  if (kind === 'interval') {
    const n = Number(everyNDays);
    if (!Number.isInteger(n) || n < 1) {
      return 'Enter a repeat count of at least 1 day, or this task will never appear.';
    }
    if (!startDate) {
      return 'Pick a starting date, or this task will never appear.';
    }
  }
  return '';
}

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
  // a field this render never touches (e.g. toggling one weekday) still
  // round-trips the rest rather than dropping it. NOT used for a kind change
  // — see `handleKindChange`, which deliberately does the opposite.
  const emit = (patch) => onChange({ ...value, ...patch });

  // A kind change starts clean: only the fields the NEW kind uses, and a
  // fireable default rather than an empty one. Never spreads the outgoing
  // `value` — that is what let a stale `startDate` (or `daysOfWeek`,
  // `daysOfMonth`, `everyNDays`) from the previous kind survive and silently
  // hold back a task under a kind whose UI never shows that field again.
  const handleKindChange = (newKind) => {
    if (newKind === 'weekly') {
      onChange({ kind: 'weekly', daysOfWeek: [new Date().getDay()] });
    } else if (newKind === 'monthly') {
      onChange({ kind: 'monthly', daysOfMonth: [new Date().getDate()] });
    } else if (newKind === 'interval') {
      onChange({ kind: 'interval', everyNDays: 1, startDate: todayYmd() });
    } else {
      onChange({ kind: 'daily' });
    }
  };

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

  const warning = unfireableWarning(kind, daysOfWeek, daysOfMonth, everyNDays, startDate);

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={kindId} className="block text-xs font-medium text-gray-600">
          Repeats
        </label>
        <select
          id={kindId}
          value={kind}
          onChange={(e) => handleKindChange(e.target.value)}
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

      {warning && (
        <p className="text-xs font-medium text-amber-700">{warning}</p>
      )}
    </div>
  );
}
