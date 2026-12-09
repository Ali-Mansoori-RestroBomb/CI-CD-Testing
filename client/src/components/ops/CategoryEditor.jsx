import { useEffect, useId, useRef, useState } from 'react';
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
 * at the old one is orphaned. Review round 2 confirmed what the server
 * actually does about this: `categoryProblem` checks key-uniqueness BEFORE
 * it checks for orphaned tasks, so dropping `key` from every category at
 * once (the shape a bug in `categoryToPayload` would actually produce, since
 * it maps over the whole list) collapses every key to `undefined` and trips
 * the DUPLICATE-key branch — "Two sections cannot share a key." — not the
 * orphan-naming message. Both are visible 400s, neither is silent data loss,
 * but the real failure mode is the less helpful of the two, so don't
 * describe them as interchangeable. `onChange` below always spreads the
 * existing category object first, so `key` (and anything else on it)
 * survives a rename or a reorder untouched.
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
 * keyboard and screen-reader users. REVIEW ROUND 2 DEVIATION, RESOLVED: the
 * brief asked for a drag handle; what first shipped here was a decorative
 * grip icon with no drag actually wired to it — an affordance that looked
 * draggable and wasn't. Dropped rather than wired: the keyboard path is the
 * one this feature actually needs, and a real pointer-drag implementation
 * (measuring row bounds, touch handling — see CategoryArranger.jsx's own
 * version of this for how much that takes) was never in scope for a list
 * capped at 12 rows.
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

/** Shaped and toned like the server's `categoryProblem` message for one
 *  orphaned section (opsProcess.controller.js) — the UI explains up front so
 *  the owner isn't stopped only by a round trip; the server still enforces
 *  the real rule if this check is ever bypassed (a second tab, a stale
 *  count). REVIEW ROUND 2, MINOR 7 — CORRECTED: this is NOT "the same
 *  message the server sends", and should never be described that way. The
 *  server names the section by its `key` (by the time it runs, the category
 *  object — and any label it had — may already be gone from the list); this
 *  runs BEFORE anything is removed, so the category's current `label` is
 *  still in hand, and using it is more useful to an owner who never sees raw
 *  keys anywhere else in this UI. That is a deliberate, better choice — just
 *  not an identical one. */
function orphanRefusal(count, label) {
  return `${count} task${count === 1 ? '' : 's'} in the "${label}" section — that section isn't in this list. Move the tasks first, or bring the section back.`;
}

/** Mirrors the server's flat rule verbatim (categoryProblem: "A process
 *  needs at least one section.") — unlike the occupied-section case above,
 *  there is no count or label to choose between key and label for, so there
 *  is no equivalent gap to get wrong here. */
const LAST_SECTION_REFUSAL = 'A process needs at least one section.';

const iconButtonClass =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 transition hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40';

function CategoryRow({ category, index, total, onRename, onDueBy, onMoveUp, onMoveDown, onDelete, registerRef }) {
  const inputId = useId();
  const dueId = useId();
  // Falls back to a 1-based row number, not the bare word "section" — same
  // reasoning as OpsBuilder.jsx's TaskRow: two freshly-added blank sections
  // must not share one accessible name.
  const label = category.label || `section ${index + 1}`;

  return (
    <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-white p-2">
      <div className="flex-1">
        {/* Positional, not a shared "Section name" (review round 2, Minor 5)
            — the delete and move controls already get this right (each names
            its own row), so the one input on a row of up to MAX_CATEGORIES
            was the odd one out: up to 12 identically-named textboxes with
            nothing to tell them apart by accessible name alone. Numbered by
            position rather than by the row's own current label, since a
            field's accessible name changing as you type the very value it
            names would be an odd experience, and would break identifying it
            mid-edit. */}
        <label htmlFor={inputId} className="sr-only">{`Section ${index + 1} name`}</label>
        <input
          id={inputId}
          type="text"
          value={category.label}
          onChange={(e) => onRename(e.target.value)}
          placeholder="Section name"
          className={fieldClass}
        />
      </div>

      {/* Optional deadline for this section's tasks ('HH:mm'; blank = none).
          Positional accessible name for the same reason as the name input. */}
      <div className="shrink-0">
        <label htmlFor={dueId} className="mb-0.5 block text-[11px] font-medium text-gray-500">Due by</label>
        <input
          id={dueId}
          type="time"
          aria-label={`Section ${index + 1} due by`}
          value={category.dueBy || ''}
          onChange={(e) => onDueBy(e.target.value)}
          className={`${fieldClass} w-28`}
        />
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          ref={(el) => registerRef(category.key, 'up', el)}
          aria-label={`Move ${label} section up`}
          disabled={index === 0}
          onClick={onMoveUp}
          className={iconButtonClass}
        >
          <IconChevronUp />
        </button>
        <button
          type="button"
          ref={(el) => registerRef(category.key, 'down', el)}
          aria-label={`Move ${label} section down`}
          disabled={index === total - 1}
          onClick={onMoveDown}
          className={iconButtonClass}
        >
          <IconChevronDown />
        </button>
        <button
          type="button"
          ref={(el) => registerRef(category.key, 'delete', el)}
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
 * `value` — this process's `categories[]` (`{ key, label, order, dueBy? }`), in any
 * order; sorted here by `order` before both rendering and every mutation, so
 * the array a caller passes in never has to already agree with its own
 * `order` field (defensive: nothing today produces that mismatch, but
 * nothing guarantees it either — see task-1/2's migration history on this
 * feature). `taskCounts` — `{ [key]: number }` — how many of THIS process's
 * (non-removed) tasks currently point at each key, computed by OpsBuilder.jsx
 * from its own live `process.tasks`, not by this component.
 */
export default function CategoryEditor({ value, onChange, taskCounts = {} }) {
  // `refusal` names WHICH refusal is showing, not the rendered string —
  // `{ type: 'occupied', key } | { type: 'last' } | null`. Review round 2,
  // Minor 3: storing the finished message text meant it stayed on screen
  // until the owner touched this editor again, even after they'd already
  // fixed the problem (removed/reassigned the offending tasks) down in the
  // task list below. Storing just the key and re-deriving the message from
  // the LIVE `taskCounts` on every render means the banner disappears the
  // instant the count it's about actually reaches zero — no extra action
  // required.
  const [refusal, setRefusal] = useState(null);

  const categories = [...(Array.isArray(value) ? value : [])].sort(
    (a, b) => (a.order ?? 0) - (b.order ?? 0),
  );

  // Review round 2, Minor 4: moving a row onto the boundary its own
  // direction points at (Move-down on the row that's about to become last,
  // Move-up on the row that's about to become first) disables the exact
  // button that currently has focus — a disabled control cannot hold focus,
  // so the browser drops it to <body>, and the next Tab/Space from the owner
  // goes nowhere useful. The row itself is still right there; only the
  // control that was clicked stopped being a valid target. `rowRefs` +
  // `pendingFocus` move focus to the OPPOSITE-direction control on the same
  // row instead, which is guaranteed enabled whenever a move was even
  // possible (a move only happens when there are >= 2 rows).
  const rowRefs = useRef({});
  const registerRef = (key, control, el) => {
    if (!rowRefs.current[key]) rowRefs.current[key] = {};
    rowRefs.current[key][control] = el;
  };
  const [pendingFocus, setPendingFocus] = useState(null);
  useEffect(() => {
    if (!pendingFocus) return;
    rowRefs.current[pendingFocus.key]?.[pendingFocus.control]?.focus();
    setPendingFocus(null);
  });

  const emit = (list) => onChange(list.map((c, i) => ({ ...c, order: i })));

  const handleRename = (key, label) => {
    setRefusal(null);
    emit(categories.map((c) => (c.key === key ? { ...c, label } : c)));
  };

  const handleDueBy = (key, dueBy) => {
    setRefusal(null);
    emit(categories.map((c) => (c.key === key ? { ...c, dueBy } : c)));
  };

  const handleMove = (key, direction) => {
    setRefusal(null);
    const idx = categories.findIndex((c) => c.key === key);
    const swapWith = idx + direction;
    if (idx < 0 || swapWith < 0 || swapWith >= categories.length) return;
    const next = [...categories];
    [next[idx], next[swapWith]] = [next[swapWith], next[idx]];
    emit(next);
    const landedOnBoundary = (direction < 0 && swapWith === 0) || (direction > 0 && swapWith === categories.length - 1);
    const clickedControl = direction < 0 ? 'up' : 'down';
    setPendingFocus({ key, control: landedOnBoundary ? (clickedControl === 'up' ? 'down' : 'up') : clickedControl });
  };

  const handleDelete = (key) => {
    const count = taskCounts[key] || 0;
    if (count > 0) {
      setRefusal({ type: 'occupied', key });
      return;
    }
    // Review round 2, Minor 6: the server refuses a wholesale save that
    // would leave `categories` empty ("A process needs at least one
    // section.") — this component already mirrors two of its other four
    // refusals locally (the orphan count, the MAX_CATEGORIES cap); leaving
    // this one server-only was an inconsistency, not a deliberate choice.
    // The outcome was always correct either way (the server still refuses),
    // this just says so before a round trip like the other two do.
    if (categories.length <= 1) {
      setRefusal({ type: 'last' });
      return;
    }
    setRefusal(null);
    emit(categories.filter((c) => c.key !== key));
  };

  const handleAdd = () => {
    setRefusal(null);
    const takenKeys = categories.map((c) => c.key);
    const label = 'New section';
    const key = categoryKeyFor(label, takenKeys);
    emit([...categories, { key, label, order: categories.length }]);
  };

  const refusalMessage = (() => {
    if (!refusal) return null;
    if (refusal.type === 'last') return LAST_SECTION_REFUSAL;
    const count = taskCounts[refusal.key] || 0;
    if (count <= 0) return null; // the fix for Minor 3 — see `refusal`'s own comment above.
    const cat = categories.find((c) => c.key === refusal.key);
    return orphanRefusal(count, cat?.label || refusal.key);
  })();

  return (
    <div className="space-y-2">
      {categories.map((c, i) => (
        <CategoryRow
          key={c.key}
          category={c}
          index={i}
          total={categories.length}
          onRename={(label) => handleRename(c.key, label)}
          onDueBy={(dueBy) => handleDueBy(c.key, dueBy)}
          onMoveUp={() => handleMove(c.key, -1)}
          onMoveDown={() => handleMove(c.key, 1)}
          onDelete={() => handleDelete(c.key)}
          registerRef={registerRef}
        />
      ))}

      {refusalMessage && <Alert variant="error">{refusalMessage}</Alert>}

      {categories.length < MAX_CATEGORIES ? (
        <button
          type="button"
          onClick={handleAdd}
          className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 px-3 py-2 text-sm font-medium text-gray-500 transition hover:border-primary-400 hover:text-primary-600"
        >
          <IconPlus /> Add section
        </button>
      ) : (
        // The spec's own soft-cap language ("not a schema limit — a message
        // in the builder"): the Add control simply disappearing at 12 gave no
        // sign of WHY, or that 12 is deliberate rather than a bug. This is
        // the message the spec asked for.
        <p className="px-1 text-xs text-gray-500">
          {`A process can have at most ${MAX_CATEGORIES} sections. Delete one to add another.`}
        </p>
      )}
    </div>
  );
}
