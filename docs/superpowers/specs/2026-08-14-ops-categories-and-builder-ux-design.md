# Operations — custom categories and a builder people can understand

**Date:** 2026-08-14
**Status:** Approved (design), not implemented
**Branch:** `chain-product`
**Follows:** `2026-08-12-restaurant-operations-design.md` (slice 1, built)

---

## Why

Two pieces of feedback from the first real look at the Build screen.

**1. The three phases are a straitjacket.** `opening | during | closing` is a hardcoded
enum. A cafe wants "Machine", a cloud kitchen wants "Dispatch", an outlet with a supplier
delivery on Tuesdays wants "Supplier day". Nothing about the engine needs three fixed
values — the enum is the only thing stopping an outlet describing its own day.

**2. Nobody is told what any of it means.** The screen presents *Phase*, *Proof* and
*System signal* as bare dropdowns. Those are our words, not a restaurant's. A new outlet
lands on a single blank task row with no example, no explanation, and no picture of what
staff will end up seeing.

---

## Categories

### Shape

`OpsProcess` gains an embedded, ordered list:

```js
categories: [{ key, label, order }]
```

- `key` is opaque and **stable** — generated once, never derived from the label. Renaming
  a category changes `label` only, so every task pointing at it follows automatically.
- `label` is free text.
- Seeded on create with Opening / During the day / Closing. Those three are a good default
  for most restaurants; they are no longer a rule.

A task's `phase` becomes `category` — the key of a category in **its own process**.
Both enums go: `OpsProcess.tasks[].phase` and `OpsRun.entries[].phase`.

**Scoped per process, by explicit decision.** A separate list per process was chosen over
one shared list per outlet, with the merged-Today consequence understood. That consequence
is resolved below rather than shipped.

Because retyping the same three sections for every new process is the common case, a new
process can **copy categories from an existing one**.

### History cannot be rewritten

Run entries snapshot the category **label** at materialisation, exactly as they already
snapshot the task label. Renaming "Closing" to "End of day" leaves last month's records
reading "Closing", because an operations log that changes retroactively is worse than none
— it is trusted.

### Deleting a category that still holds tasks is refused

With a message naming the count: *"3 tasks are in this section. Move them first."*
Silently reassigning someone's tasks is exactly the kind of invisible data change that
erodes trust in the screen. Deleting an empty category is unremarkable and allowed.

### A soft cap of 12 per process

Not a schema limit — a message in the builder. Past a dozen sections the staff screen stops
being a checklist and becomes a filing cabinet.

---

## The Today screen — resolving the consequence

Per-process categories create an obvious failure: two processes running today, each with
its own sections, merged into one screen with no natural order.

Staff on a phone want **one list of what to do now**, not a tour of the processes it came
from. So Today keeps merging, and groups by **category label across processes**:

- Two processes that both have "Opening" merge into **one** Opening section. Matching is on
  the normalised label (trimmed, case-folded) — the same rule
  `chainOfferResolver.normalizeName` already uses for dish names.
- A process with "Prep" that no other process has gets its own section.
- **Order:** by the first process that uses the label (processes in creation order), then by
  that category's position within it.

So an outlet that keeps the default three sees exactly today's screen. An outlet that
invents "Supplier day" sees it appended in a predictable place. The existing grouping
already tolerates unrecognised values rather than dropping them; this makes that ordering
deliberate instead of incidental.

---

## The builder

### Plain language, with a hint under every field

| Today | Becomes | Hint underneath |
|---|---|---|
| Task | Task | *What staff will see on their phone* |
| Phase | **Section** | *Where this sits in the day* |
| Assigned to | Assigned to | *Anyone with this role can tick it — the record shows who did* |
| Proof | **What staff must attach** | *Nothing, a short note, or a photo* |
| System signal | **Tick itself when…** | *RestroBomb already sees this happen, so nobody re-declares it* |
| Repeats | Repeats | *Which days this appears. Every day unless you narrow it* |

Hints are always visible — no dismissal, no state to manage, and present on the tenth visit
as well as the first.

### A task row starts small

Collapsed, a row is **label + section**. *More options* reveals assignee, proof, signal and
recurrence. Most tasks are a plain daily tick, and five dropdowns overstate that effort.

**A row whose task already carries a non-default value opens expanded** — otherwise a photo
requirement or a system signal would be invisible behind a collapsed control, which is worse
than the crowding it fixes.

### Templates instead of a blank row

A new process offers *Start from a template* or *Start empty*. Each template carries its own
categories **and** tasks:

1. **Cafe daily** — Opening (machine flush, fridge temperature, display case stocked, lights
   and AC on) · During the day (bin check, table wipe-down) · Closing (machine clean, cash
   count, bins out, lights off)
2. **Closing routine** — a single Closing section, for an outlet that only wants the end of
   the day covered
3. **Full day** — the 14-row sheet 9 Teas actually runs, which is where this feature came
   from: opening photo, cleaning check, stock check, kitchen prep with photo, equipment
   check, uniform check, apps switched on, social posted, inbox checked, wastage entry,
   night prep, closing clean, expenses sent, day tally

**Templates set `autoSource` where one applies** — stock check, wastage entry, expenses
sent and day tally arrive already wired to their signals. That is the clearest possible
demonstration that half the sheet ticks itself, which is the feature's main argument and
currently invisible until someone configures it by hand.

### A live preview of the staff view

Beside the builder, a phone-shaped panel rendering what staff will see, updating as they
type — sections in order, tasks under them, proof and system-tick badges shown as staff
will see them. It teaches the Opening/During/Closing structure by showing it.

Labelled *"Your staff will see these alongside your other processes"* when more than one
process is active, so the preview never implies it is the whole screen.

---

## Migration

One idempotent script:

- every existing `OpsProcess` gains the three default categories
- every task's `phase` maps to the matching category key
- every existing `OpsRun` entry gains its snapshot `categoryLabel` from its old `phase`

Trivial in practice — the flag is on for one store with one process — but it must exist and
be safe to run twice, because it will be run against a database where someone has already
been testing.

---

## Testing

- **Categories:** create, rename, reorder, delete an empty one; deleting a non-empty one is
  refused with the count; the 12 cap warns.
- **Renaming does not rewrite history** — rename a category after a run exists, assert
  yesterday's entry still reads the old label. Bite-test by removing the snapshot.
- **Stable keys** — rename a category, assert every task in it still points at it and no
  task is orphaned. This is the `_id` round-trip lesson from the builder, one level up.
- **Today grouping:** two processes sharing a label merge into one section; distinct labels
  get their own; ordering follows first-use then position; a category label differing only
  in case or trailing space still merges.
- **Progressive disclosure:** a task with a photo requirement or a system signal renders
  expanded; a plain daily task renders collapsed.
- **Templates:** each produces a process whose tasks all pass `appliesOn` for a realistic
  date — a template that ships an unfireable recurrence would be the worst possible first
  impression. Assert the `autoSource` wiring on the four signal-backed rows.
- **Migration:** running it twice changes nothing the second time; a process created after
  it runs is unaffected.

Every new guard gets bite-tested — reverted, watched fail, restored. Seventeen tests on this
branch have turned out to assert nothing, and three of those were in this builder.

---

## Out of scope

Sharing categories across processes (explicitly rejected above). Reordering tasks by drag
within a section — the existing `order` field already persists and nothing yet writes it
from the UI; that is its own change. Chain-level templates pushed down to branches, which
belongs to the ops chain roll-up.
