# Runbook — Utility bills rollout

Spec: `docs/superpowers/specs/2026-10-23-utility-bills-design.md`. Feature is dark
behind `Restaurant.flags.utilityBills` (default off). **No data migration.**

## 1. Deploy

1. Push `main`.
2. Restart the server. This registers the 15-minute reminder cron (cron worker only)
   and builds the new indexes (`BillOccurrence (billId, periodKey)` unique,
   `BillReminderLog (occurrenceId, recipientKey, slot)` unique, and
   `Expense (billOccurrenceId)` partial on `{ billOccurrenceId: { $type: 'objectId' } }`).
   The Expense index is new on this branch, so no existing prod index name conflicts.
3. Build and publish the client (dashboard + chain console).
4. Confirm `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_EMAIL` are set. Without
   them no push is sent (in-app popups still work).

## 2. Turn it on for a store

```bash
cd server && node src/scripts/set-store-flag.js utilityBills on "<store>" --apply
```

The script matches store names by substring. On a DB with similar names (for example
"Sip & Kush — Test Branch B") flip by exact `_id` instead. Until the flag is on,
every `/bills` route answers 404.

## 3. Chain access (9 Teas)

Role presets are seeds; the existing 9 Teas COO does not pick them up.

1. Chain console -> Team -> the COO: set **Bills = Full** (or tick view + pay + manage).
2. Same member, branch side: tick `bills` so the outlet routes accept them.
3. The COO opens chain console -> Bills -> **Turn on phone alerts** (per device).

## 4. Owner setup

Each outlet owner opens **Bills** and adds the recurring bills (rent, electricity,
water, internet ...) with the usual amount and due day. The payment mode is picked
when a month is marked paid. A bill added after this month's due day starts next month
(the form shows "First reminder: <date>"), so a rent already entered on the Expenses
page this month is not asked for again.

## 5. Smoke test (Sip & Kush only)

1. Flip the flag on Sip & Kush.
2. Add a bill due in 3 days; open the dashboard and check the popup.
3. Wait for the 09:00 outlet-local slot, or run `runBillReminders(new Date())`
   manually from a server shell; confirm one push and that a second run sends none.
4. Mark paid in cash; check the drawer close shows the expense.
5. Mark unpaid; check the expense is voided and the occurrence is open again.
6. Reject a paid bill's pending expense (outlet and chain) and confirm the bill reopens.

## Known limits

- Online only; not available on the offline hub.
- A whole-day cron outage skips that day's `before_3d` / `due_day` reminder; overdue
  reminders resume the next day.
- The chain popup can show **Mark paid** on branches where the member is view-only;
  the server refuses it.
- Dismissing the dashboard popup only snoozes it for the page session.
