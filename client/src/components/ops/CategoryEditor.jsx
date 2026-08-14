import { useId, useState } from 'react';
import { categoryKeyFor, MAX_CATEGORIES } from '../../config/opsCategories.js';
import Alert from '../ui/Alert.jsx';

/**
 * The section list for one process — the owner's own words for what used to
 * be the fixed opening/during/closing enum. Sits above the task list in
 * OpsBuilder.jsx's ProcessCard, fully controlled the same way
 * RecurrenceEditor.jsx is: every change emits the WHOLE `categories` array
 * (never a partial patch), because the server replaces `categories` and
 * `tasks` wholesale together in the same request (opsProcess.controller.js's
 * createProcess/updateProcess) — a partial merge here would make "I deleted
 * a section" indistinguishable from "I did not send that section".
 *
 * THE LANDMINE (task-5 brief — the third time this shape has appeared in
 * this feature, after the task list's `_id` twice): a category's `key` is
 * generated ONCE (opsCategory.service.js's categoryKeyFor) and never
 * re-derived from the label, so a rename must change `label` only and leave
 * `key` untouched. Every task pointing at a category names it by `key`, not
 * by array position or label — drop the key on round-trip and a rename
 * becomes a delete-plus-create: the key changes, every task still pointing
 * at the old one is orphaned, and the server's `categoryProblem` guard
 * (task 3) now refuses the whole save with a 400 naming the count and the
 * orphaned section, rather than silently losing those tasks. `onChange`
 * below always spreads the existing category object first, so `key` (and
 * anything else on it) survives a rename or a reorder untouched.
 *
 * `order` is NOT independently editable — the array position IS the order,
 * always. So every emit recomputes `order: index` for the whole list rather
 * than trying to preserve a stored value the way OpsBuilder.jsx's
 * `taskToPayload` has to for tasks (where `order` can legitimately disagree
 * with array position because tasks are filtered before rendering). Nothing
 * filters this list, so there is no equivalent case here — recomputing on
 * every change is strictly correct, not a shortcut.
 *
 * Reordering is keyboard-reachable (up/down buttons, matching
 * OffersPage.jsx's banner reorder controls) because drag alone excludes
 * keyboard and screen-reader users. The grip icon on each row is a purely
 * decorative affordance — no pointer-drag is wired to it — not a second,
 * mouse-only path to the same result.
 */

const fieldClass =
  'w-full rounded-lg border border-gray-300 px-2.5 py-1.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500';

function IconPlus({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M12 4v16m8-8H4" />
    </svg>
  );
}

function IconTrash({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
    </svg>
  );
}

function IconChevronUp({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
    </svg>
  );
}

function IconChevronDown({ className = 'h-4 w-4' }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
    </svg>
  );
}

/** Purely decorative — no drag is wired to it. See the module docblock. */
function IconGrip({ className = 'h-3.5 w-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <circle cx="7" cy="5" r="1.4" /><circle cx="13" cy="5" r="1.4" />
      <circle cx="7" cy="10" r="1.4" /><circle cx="13" cy="10" r="1.4" />
      <circle cx="7" cy="15" r="1.4" /><circle cx="13" cy="15" r="1.4" />
    </svg>
  );
}

/** Same wording shape the server's `categoryProblem` uses for one orphaned
 *  section (opsProcess.controller.js) — the UI explains up front so the
 *  owner isn't stopped only by a round trip; the server still enforces the
 *  real rule if this check is ever bypassed (a second tab, a stale count). */
function orphanRefusal(count, label) {
  return `${count} task${count === 1 ? '' : 's'} in the "${label}" section — that section isn't in this list. Move the tasks first, or bring the section back.`;
}

const iconButtonClass =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40';

function CategoryRow({ category, index, total, onRename, onMoveUp, onMoveDown, onDelete }) {
  const inputId = useId();
  // Falls back to a 1-based row number, not the bare word "section" — same
  // reasoning as OpsBuilder.jsx's TaskRow: two freshly-added blank sections
  // must not share one accessible name.
  const label = category.label || `section ${index + 1}`;

  return (
    <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white p-2">
      <span className="shrink-0 text-gray-300" aria-hidden="true">
        <IconGrip />
      </span>

      <div className="flex-1">
        <label htmlFor={inputId} className="sr-only">Section name</label>
        <input
          id={inputId}
          type="text"
          value={category.label}
          onChange={(e) => onRename(e.target.value)}
          placeholder="Section name"
          className={fieldClass}
        />
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          aria-label={`Move ${label} section up`}
          disabled={index === 0}
          onClick={onMoveUp}
          className={iconButtonClass}
        >
          <IconChevronUp />
        </button>
        <button
          type="button"
          aria-label={`Move ${label} section down`}
          disabled={index === total - 1}
          onClick={onMoveDown}
          className={iconButtonClass}
        >
          <IconChevronDown />
        </button>
        <button
          type="button"
          aria-label={`Delete ${label} section`}
          onClick={onDelete}
          className={`${iconButtonClass} hover:bg-danger-50 hover:text-danger-600`}
        >
          <IconTrash />
        </button>
      </div>
    </div>
  );
}

/**
 * `value` — this process's `categories[]` (`{ key, label, order }`), in any
 * order; sorted here by `order` before both rendering and every mutation, so
 * the array a caller passes in never has to already agree with its own
 * `order` field (defensive: nothing today produces that mismatch, but
 * nothing guarantees it either — see task-1/2's migration history on this
 * feature). `taskCounts` — `{ [key]: number }` — how many of THIS process's
 * (non-removed) tasks currently point at each key, computed by OpsBuilder.jsx
 * from its own live `process.tasks`, not by this component.
 */
export default function CategoryEditor({ value, onChange, taskCounts = {} }) {
  const [refusal, setRefusal] = useState('');

  const categories = [...(Array.isArray(value) ? value : [])].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0),
  );

  const emit = (list) => onChange(list.map((c, i) => ({ ...c, order: i })));

  const handleRename = (key, label) => {
    setRefusal('');
    emit(categories.map((c) => (c.key === key ? { ...c, label } : c)));
  };

  const handleMove = (key, direction) => {
    setRefusal('');
    const idx = categories.findIndex((c) => c.key === key);
    const swapWith = idx + direction;
    if (idx < 0 || swapWith < 0 || swapWith >= categories.length) return;
    const next = [...categories];
    [next[idx], next[swapWith]] = [next[swapWith], next[idx]];
    emit(next);
  };

  const handleDelete = (key) => {
    const cat = categories.find((c) => c.key === key);
    const count = taskCounts[key] || 0;
    if (count > 0) {
      setRefusal(orphanRefusal(count, cat?.label || key));
      return;
    }
    setRefusal('');
    emit(categories.filter((c) => c.key !== key));
  };

  const handleAdd = () => {
    setRefusal('');
    const takenKeys = categories.map((c) => c.key);
    const label = 'New section';
    const key = categoryKeyFor(label, takenKeys);
    emit([...categories, { key, label, order: categories.length }]);
  };

  return (
    <div className="space-y-2">
      {categories.map((c, i) => (
        <CategoryRow
          key={c.key}
          category={c}
          index={i}
          total={categories.length}
          onRename={(label) => handleRename(c.key, label)}
          onMoveUp={() => handleMove(c.key, -1)}
          onMoveDown={() => handleMove(c.key, 1)}
          onDelete={() => handleDelete(c.key)}
        />
      ))}

      {refusal && <Alert variant="error">{refusal}</Alert>}

      {categories.length < MAX_CATEGORIES && (
        <button
          type="button"
          onClick={handleAdd}
          className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 px-3 py-2 text-sm font-medium text-gray-500 transition hover:border-primary-400 hover:text-primary-600"
        >
          <IconPlus /> Add section
        </button>
      )}
    </div>
  );
}
