import { categoryKeyFor } from './opsCategories.js';

/**
 * Starting points for a new `OpsProcess`, offered by `TemplatePicker.jsx`
 * instead of the blank first task row every builder used to open on. An
 * empty builder is the hardest moment in this feature — nothing to react to,
 * nothing to edit, just a blank row the owner has to invent from nothing. A
 * filled checklist someone edits is far easier than one they have to build
 * from a blank page, so each entry here is a real, usable starting point:
 * pick one, delete what doesn't apply, rename what does.
 *
 * THE RULE THAT MATTERS MOST: every task in every template must be able to
 * fire. `opsTemplates.test.js` imports the REAL `appliesOn` from
 * `server/src/services/opsRecurrence.service.js` (a cross-package import,
 * deliberate — see that test file's own header) and asserts every task's
 * `recurrence` matches at least one of five fixed dates. A template shipping
 * an unfireable recurrence would be the worst possible first impression: the
 * owner's very first checklist would silently never appear, with nothing on
 * screen to explain why.
 *
 * `autoSource` is wired ONLY on `full-day`'s four reachable signals (stock
 * check, wastage entry, expenses sent, day tally) — see AUTO_SOURCES on
 * `server/src/models/OpsProcess.js`. `aggregator_live` is deliberately never
 * used here: it requires the `aggregatorSync` plan feature, off on the pilot
 * outlet, so a template task riding on it could never tick for the one
 * customer this ships to first. A task carrying an `autoSource` can never be
 * hand-ticked (the same file's own rule), so its `proof` is always `'none'`
 * here — a photo requirement on a system-ticked task is unreachable.
 *
 * Each template mints its OWN `categories[]` via `categoryKeyFor` (the same
 * slug rule `CategoryEditor.jsx` uses when an owner clicks "Add section") —
 * never hand-written — so a task's `category` is guaranteed to name a key
 * that is actually IN that template's own `categories` list, not merely one
 * that looks right by eye.
 *
 * REMOVED (final review, finding 5): each task used to also carry a
 * hand-written `order: N`. `OpsBuilder.jsx`'s `taskFromTemplate` never reads
 * it — a template task's order is always the ARRAY INDEX at the moment it is
 * applied — so the field was dead from the day it was written, kept in sync
 * with array position only by construction. A trap, not a feature: reorder
 * one of these arrays later (add a row in the middle, say) without also
 * renumbering every `order:` below it, and the two would silently disagree
 * with nothing to catch it. Removed rather than made authoritative, since
 * nothing downstream wants a template's own opinion about order once it has
 * been dropped into a specific, editable process.
 */

/** Slugs `labels` into `{ key, label, order }` the same way the builder does
 *  when an owner adds a section by hand, and returns a lookup by label so the
 *  task list below can reference `BY_LABEL['Opening'].key` instead of
 *  retyping a hand-slugged string that could silently drift from what
 *  `categoryKeyFor` would actually produce. */
function buildCategories(labels) {
  const taken = [];
  const categories = labels.map((label, order) => {
    const key = categoryKeyFor(label, taken);
    taken.push(key);
    return { key, label, order };
  });
  const byLabel = Object.fromEntries(categories.map((c) => [c.label, c]));
  return { categories, byLabel };
}

const DAILY = { kind: 'daily' };
const role = (r) => ({ kind: 'role', role: r });

// ---------------------------------------------------------------------------
// 1. Cafe daily — a counter-service cafe's opening/mid-day/closing routine.
// ---------------------------------------------------------------------------

const cafe = buildCategories(['Opening', 'During the day', 'Closing']);

const CAFE_DAILY = {
  id: 'cafe-daily',
  name: 'Cafe daily',
  blurb: 'Opening, mid-day and closing checks for a counter-service cafe.',
  categories: cafe.categories,
  tasks: [
    { label: 'Machine flush', category: cafe.byLabel['Opening'].key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Fridge temperature check', category: cafe.byLabel['Opening'].key, assignee: role('kitchen'), proof: 'note', recurrence: DAILY },
    { label: 'Display case stocked', category: cafe.byLabel['Opening'].key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Lights and AC on', category: cafe.byLabel['Opening'].key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
    { label: 'Bin check', category: cafe.byLabel['During the day'].key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
    { label: 'Table wipe-down', category: cafe.byLabel['During the day'].key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
    { label: 'Machine clean', category: cafe.byLabel['Closing'].key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Cash count', category: cafe.byLabel['Closing'].key, assignee: role('cashier'), proof: 'note', recurrence: DAILY },
    { label: 'Bins out', category: cafe.byLabel['Closing'].key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Lights off', category: cafe.byLabel['Closing'].key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
  ],
};

// ---------------------------------------------------------------------------
// 2. Closing routine — a single Closing section, for an outlet that only
//    wants the end of the day covered. Deliberately not just daily rows: a
//    weekly deep clean shows recurrence is a separate axis from section, the
//    same "deep clean every Sunday at closing" example the design spec uses
//    to explain why phase/category and recurrence are two fields, not one.
//    Tuesday (not Sunday) so it lands on one of opsTemplates.test.js's five
//    fixed fireability dates (2026-09-01) — a real slow weekday for most
//    single-outlet restaurants, not just a test-date accident.
// ---------------------------------------------------------------------------

const closing = buildCategories(['Closing']);

const CLOSING_ROUTINE = {
  id: 'closing-routine',
  name: 'Closing routine',
  blurb: 'Just the end of the day — cash, equipment and doors, nothing else.',
  categories: closing.categories,
  tasks: [
    { label: 'Cash count', category: closing.byLabel['Closing'].key, assignee: role('cashier'), proof: 'note', recurrence: DAILY },
    { label: 'Equipment switched off', category: closing.byLabel['Closing'].key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Bins taken out', category: closing.byLabel['Closing'].key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Floors mopped', category: closing.byLabel['Closing'].key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
    { label: 'Doors locked', category: closing.byLabel['Closing'].key, assignee: role('manager'), proof: 'none', recurrence: DAILY },
    {
      label: 'Weekly deep clean (grease trap)',
      category: closing.byLabel['Closing'].key,
      assignee: role('kitchen'),
      proof: 'photo',
      recurrence: { kind: 'weekly', daysOfWeek: [2] }, // Tuesday
    },
  ],
};

// ---------------------------------------------------------------------------
// 3. Full day — the 14-row sheet 9 Teas actually runs, which is where this
//    whole feature came from (docs/superpowers/specs/2026-08-12-restaurant-
//    operations-design.md). Rows kept recognisable, in their original order,
//    rather than tidied into something generic. Stock check, wastage entry,
//    expenses sent and day tally carry the four reachable `autoSource`
//    signals — the clearest demonstration that half the sheet ticks itself.
// ---------------------------------------------------------------------------

const fullDay = buildCategories(['Opening', 'During the day', 'Closing']);
const { Opening, 'During the day': During, Closing } = fullDay.byLabel;

const FULL_DAY = {
  id: 'full-day',
  name: 'Full day',
  blurb: 'The 14-step sheet a full-service kitchen runs, opening to close — half of it ticks itself.',
  categories: fullDay.categories,
  tasks: [
    { label: 'Opening photo', category: Opening.key, assignee: role('supervisor'), proof: 'photo', recurrence: DAILY },
    { label: 'Cleaning check', category: Opening.key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
    { label: 'Stock check', category: Opening.key, assignee: role('manager'), proof: 'none', recurrence: DAILY, autoSource: 'stock_submitted' },
    { label: 'Kitchen prep with photo', category: Opening.key, assignee: role('kitchen'), proof: 'photo', recurrence: DAILY },
    { label: 'Equipment check', category: Opening.key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Uniform check', category: Opening.key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
    { label: 'Apps switched on', category: Opening.key, assignee: role('manager'), proof: 'none', recurrence: DAILY },
    { label: 'Social posted', category: During.key, assignee: role('manager'), proof: 'none', recurrence: DAILY },
    { label: 'Inbox checked', category: During.key, assignee: role('manager'), proof: 'none', recurrence: DAILY },
    { label: 'Wastage entry', category: During.key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY, autoSource: 'waste_logged' },
    { label: 'Night prep', category: Closing.key, assignee: role('kitchen'), proof: 'none', recurrence: DAILY },
    { label: 'Closing clean', category: Closing.key, assignee: role('supervisor'), proof: 'none', recurrence: DAILY },
    { label: 'Expenses sent', category: Closing.key, assignee: role('accountant'), proof: 'none', recurrence: DAILY, autoSource: 'expense_recorded' },
    { label: 'Day tally', category: Closing.key, assignee: role('manager'), proof: 'none', recurrence: DAILY, autoSource: 'day_closed' },
  ],
};

export const OPS_TEMPLATES = [CAFE_DAILY, CLOSING_ROUTINE, FULL_DAY];
