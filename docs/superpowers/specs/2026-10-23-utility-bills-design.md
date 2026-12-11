# Utility Bills — calendar, reminders, auto-expense

Date: 2026-10-23. Requested by 9 Teas (client ask #20), built for every outlet.

## Why

An electricity bill at a 9 Teas outlet was missed. Nobody owned "remember the
bill" — the due date lived in someone's head. Rent, electricity, water, gas,
internet, society maintenance and similar bills come round every month on
roughly the same day, and missing one costs a late fee, a disconnection, or a
landlord conversation.

Success: every recurring bill an outlet has is on one calendar; the owner, the
manager and (for a chain) the COO are reminded before it is due and nagged while
it is overdue; marking it paid stops the nagging AND records the money as an
expense, so nobody has to enter it twice.

## Goals

1. An outlet keeps a list of **recurring bills** (name, kind, usual due day,
   usual amount optional).
2. A **calendar** shows this month and next month, every bill on its due date,
   each in one of four states: **upcoming**, **due soon**, **overdue**, **paid**.
3. **Reminders** to owner + manager (and chain COO): 3 days before, on the due
   date, then daily while overdue — until marked paid.
4. **Popup** on opening the dashboard (and the chain console for the COO) that
   lists bills due soon / overdue, each with a **Mark paid** button. It comes
   back on every open until nothing is due soon or overdue.
5. **Per-month edit**: when the actual bill arrives, the amount and due date for
   that month can be changed without touching the recurring bill.
6. **Mark paid** records who, when, how much, how it was paid, optional receipt
   photo — and **automatically creates an Expense**.
7. Chain: the **COO sees every outlet's bills on one calendar** in the chain
   console and gets the same reminders.

## Non-goals

- Paying bills from inside RestroBomb (no BBPS / UPI-collect / bank integration).
- Reading the amount off a bill photo (OCR). Possible later; not now.
- Non-monthly cycles beyond the simple ones below (no "every 45 days").
- Head-office-paid bills (a chain paying an outlet's rent centrally). Every bill
  belongs to one outlet and is paid by that outlet.
- WhatsApp / SMS reminders. Push + in-app only.

## Anti-goals (would make this a failure even if it "works")

- **Double counting.** A bill marked paid must produce exactly one Expense, even
  on double-tap, retry, or two people tapping at once.
- **Cash drifting.** A cash payment must reduce the drawer / cash position
  exactly like a normal cash expense does today — nothing new, nothing missing.
- **Reminder spam.** One reminder per bill per person per reminder-slot. The cron
  running twice, two server workers, or a restart must not send twice.
- **Nagging after paid.** Once a month's bill is paid, no further reminder or
  popup for that month, anywhere.
- **Leaking across tenants.** A chain member sees only branches of their own
  chain they are granted; an outlet sees only its own bills.

## Decided with the user

- Platform-wide feature, requirement from 9 Teas.
- Reminders go to owner and manager; for a chain also the COO.
- Timing: 3 days before, on the due date, daily while overdue. Popup on every
  dashboard open while anything is due soon / overdue, with Mark paid.
- Marking paid records the expense automatically.
- COO sees all outlets on one calendar and gets reminders.

## Claude's calls (user may override)

- **Who manages the list:** only the **owner** (and a chain member with the
  `bills:manage` grant, i.e. the COO) may add, edit or archive a recurring bill.
  A **manager** may edit **this month's** amount / due date and **mark paid**.
  Other roles see nothing.
- **Rollout:** `Restaurant.flags.utilityBills`, default **false**, flipped per
  outlet with `set-store-flag.js` (by exact `_id` on DBs with similar names).
  9 Teas first. Not plan-gated (operational, like attendance lock).
- **"Due soon"** = due within the next 3 days (inclusive of the due date itself
  being "due today", shown as its own label in the UI).
- **COO phone notifications** need a new capability: the chain console has no web
  push today (`OwnerPushSubscription` is keyed by `restaurantId`+role, chain
  members have none). This feature adds chain-member push subscriptions. Without
  them the COO would only see the popup when they happen to open the console.

## How it behaves

### Recurring bill (the template)

Per outlet:
- `name` (free text, e.g. "MSEB electricity — Vasai"), `kind` one of
  `rent | electricity | water | gas | internet | phone | maintenance | other`.
- `dueDay` 1–31. A month shorter than `dueDay` uses its last day.
- `cycle`: `monthly` (default), `quarterly`, `yearly`. Quarterly/yearly carry a
  `startMonth` so we know which months it falls in.
- `usualAmount` optional (paise / rupees per existing Expense convention).
- `expenseCategoryId`: which ExpenseCategory the auto-expense goes into.
  Defaulted from `kind` — `rent` → "Rent", everything else → "Utilities" (both
  global seed categories exist today) — and editable.
- `paidTo` optional (landlord name, "MSEB"), `accountRef` optional (consumer no.)
  — shown on the card so whoever pays has the number in front of them.
- `archived` instead of delete. Archiving stops future months; history stays.

### Monthly occurrence

Each month a bill falls in gets one **occurrence** for that outlet: due date,
amount (starts as `usualAmount`, may be null), status `open | paid | skipped`.
Occurrences are created lazily (on read of the calendar and by the reminder
cron) for the current and next month, idempotently — one per
`(billId, periodKey)` enforced by a unique index. Editing this month's amount or
due date edits the occurrence, never the template. Editing the template's
`dueDay` / `usualAmount` changes only occurrences that are still open AND have
not been individually edited.

`skipped` exists for "no bill this month" (e.g. landlord waived a month). Owner
only. Skipped stops reminders and creates no expense.

State shown on the calendar (computed, not stored): `paid` / `skipped` if so;
else `overdue` if today (outlet business date) > due date; `due soon` if within
3 days; else `upcoming`.

### Mark paid

Input: amount (required; prefilled from the occurrence), paid date (default
today; may be back-dated, not future), payment mode
`cash | upi | card | bank`, for cash the source `drawer | reserve` (existing
Expense `cashSource`), optional receipt photo (existing receipt upload path),
optional note.

- `credit` is **not** offered: on Expense it means a supplier-credit bill, which
  is a different thing.
- Creates **one Expense** through the same creation logic the expenses
  controller uses today (`type: 'expense'`, the bill's category, `paidTo`,
  `occurredAt` = paid date, `recordedBy` = the person, a note like
  "Electricity — Oct 2026 (bill reminder)"), so the existing approval rule,
  cash-position and drawer effects apply unchanged. The Expense carries a link
  back to the occurrence; the occurrence stores the expenseId.
- **Approval** follows today's rule exactly: owner entries are approved; a
  non-owner entry at or above `settings.expenses.approvalThreshold` (default
  ₹2000) is `pending` until the owner approves. The occurrence counts as **paid**
  either way — someone handled it, so reminders stop. If that expense is later
  **rejected or voided**, the occurrence goes back to **open** and reminders
  resume.
- **Chain-console payments (decided by the user):** a chain member with
  `bills:manage` marking paid from the chain console creates an **approved**
  Expense straight away (no outlet-owner approval), with
  `recordedBy.role = 'chain'` and the member's name. A member with only `bills`
  (no `manage`) follows the normal non-owner threshold rule. The chain console
  offers **no cash** mode — only `upi | card | bank` — so a remote payment never
  touches a drawer; the server refuses `cash` on the chain route.
- **Exactly once:** the occurrence is claimed with a conditional update
  (`status: 'open'` → `paid`) before the Expense is created; a loser of the race
  gets 409 "Already marked paid by X". If Expense creation fails after the claim,
  the claim is rolled back so the bill can be paid again.
- **Undo:** the outlet owner or a chain member with `bills:manage` can "Mark
  unpaid" at any time; it voids the linked Expense (existing void path) and
  reopens the occurrence.
- **Edits to the expense afterwards** (amount, mode, date via the Expenses page)
  are not copied onto the occurrence. The occurrence shows the linked Expense's
  *current* amount / mode by reading it. Only void or reject reopens the bill; an
  edit that sends the expense back to `pending` leaves the bill paid.

### Reminders

A cron on the cron worker, every 15 minutes, per outlet with the flag on, in the
outlet's timezone:
- slot `before_3d` — on (due date − 3 days), from 09:00 local
- slot `due_day` — on the due date, from 09:00 local
- slot `overdue:<YYYY-MM-DD>` — every day after the due date, from 09:00 local,
  until paid / skipped

De-dup: insert a reminder-log row unique on `(occurrenceId, recipientKey, slot)`
first, send only if the insert won (same pattern as `OpsReminderLog`).

Recipients:
- Outlet **owner** and active **managers** — web push to their dashboard
  subscriptions plus an in-app Notification (new types `bill_due`,
  `bill_overdue`, audience owner + manager only, `refId` = occurrence id, so the
  existing open-notification dedupe applies). Marking paid **resolves** those
  notifications.
- Chain members of that outlet's chain holding `bills` — chain push (new) and the
  chain-console popup.

Push copy, plain: "Electricity bill due in 3 days — ₹4,200, Vasai" / "Rent is
overdue by 2 days — Nalasopara". Tapping opens the bills page on that month.

### Popup

On dashboard load for owner / manager when the flag is on: if any occurrence is
due soon or overdue, a modal lists them (overdue first, then by due date), each
row with name, outlet, amount, due date, state, and **Mark paid**. "Remind me
later" closes it for this page session; it returns on the next dashboard open /
reload. It never blocks the POS screens — it shows on the dashboard landing
only.

Chain console: same modal for a member with `bills`, across their branches, with
the outlet name on every row.

### Screens

- Outlet: **Bills** page (`/bills`) — month calendar with this month and next,
  a list view below it, add/edit recurring bill form (owner), per-occurrence
  sheet (edit this month / mark paid / skip / mark unpaid).
- Chain console: **Bills** tab — the same calendar across all granted branches,
  filter by branch, each entry labelled with the branch. Mark paid from here
  creates the expense in that branch.
- Mobile-first; no emoji, inline SVG icons only (house rule).

### Permissions

- Outlet: new #28 module `bills` (one segment, `bills` — `moduleForPath` keys on
  the first path segment). Route gates: list/calendar/mark-paid/edit-month =
  owner or manager; template create/edit/archive and skip = owner.
- Chain: new chain module `bills` with action `manage` (template CRUD + skip).
  Viewing and marking paid need `bills`. COO preset gains `bills` and
  `bills:manage`, and the branch-side `bills` permission; presets are seeds, so
  the existing 9 Teas COO must be granted by hand (deploy step). Head-office
  actions only touch branches with `flags.utilityBills` on.

> **Note, 2026-10-23 (as built):** the chain permission shape is finance-style, not
> `manage`-only. The chain module `bills` has actions `pay` and `manage`: bare
> `bills` is Full (including auto-approved payments), `bills:view` sees only,
> `bills:pay` adds paying and editing one month, `bills:manage` adds templates,
> skip and unpay. COO and CEO presets get bare `bills`. A chain payment with manage
> power (or by the owner) is approved; otherwise the threshold rule applies. The
> chain never pays in cash. Every chain write re-checks permission in the controller.

## Constraints

- Flag-gated, off by default (house rule).
- Every Expense still goes through the existing creation rules; this feature must
  not write Expense rows by a second, divergent path.
- Not part of `computeCashFlow` / cash position directly — the Expense it
  creates already is.
- Timezone / business date: use the outlet's own business-date helpers, as the
  attendance and ops crons do.
- Tests: `node --test` + mongodb-memory-server on the server; vitest on the
  client. Test data only on Sip & Kush / `restrobomb_test`.

## Builder-check calls (Claude's, user may override)

- **Online only.** Bills are not part of the offline hub; no new hub opType.
- **COO inside a branch:** a `custom` branch role holding the `bills` tick passes
  the outlet routes for view / edit-this-month / mark-paid, the way
  `requireExpenseAccess` admits the cash module. Template CRUD, skip and undo
  stay owner-only on the outlet routes (the COO does those from the chain
  console with `bills:manage`).
- **Recipients are identities, not people.** The outlet owner login and a chain
  member login are separate identities with separate push subscriptions; each
  gets its own reminder. `recipientKey` is `staff:<id>` or `member:<id>`. A person
  holding both may get two pushes for the same slot — accepted.
- Chain owners (`isOwner`) receive chain reminders only if they hold `bills`
  (owners hold everything by default, so in practice yes).

## Left to the builder

- Model and file names, exact route paths, cron cadence within "about every 15
  minutes".
- Calendar component (build with Tailwind; no new heavy calendar dependency
  unless one is already in the client).
- How the chain push subscription is stored (new collection vs. extending the
  existing one) — as long as it is keyed to the chain member and cleaned up on
  deactivation.
