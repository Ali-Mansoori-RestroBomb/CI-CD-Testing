# Cash envelope — design

**Date:** 2026-10-07
**Status:** written autonomously (user instruction 2026-10-07: "start the next 9 Teas item without me"); every product decision is listed in §9 for the user to confirm or change.
**Asked by:** 9 Teas Cafe — requirements sheet #18: "Invlop cash deposit — Cash deposit expns show on cash register and auto deduct in Cash Invlop".

## 1. What 9 Teas does today (prod, read-only, 2026-10-07)

- All four 9 Teas outlets run the extended daily report (`flags.dailyReportBankOut`). At every drawer close the cashier types a **float to keep for tomorrow** (`ShiftReport.retainedFloat`); the rest of the counted cash is "cash to bank" (`counted − retainedFloat`). 233 closes so far carry a retained float — e.g. Cafe 4 Oct: counted ₹815, kept ₹105, ₹710 to bank.
- That cash goes into an **envelope** and sits there until someone takes it to the bank. Nothing in the app tracks the envelope: no balance, no record of the bank deposit. The global "Bank Deposit" withdrawal category exists but 9 Teas has never used it.
- Three `type: 'deposit'` entries mention the envelope in their notes ("enevlop", "cash deposited 406") — staff trying to record it with the only tool available, which actually adds cash INTO the drawer (the opposite of what happened).

## 2. What #18 means

1. Keep a running **envelope balance** per outlet: cash moved out of the drawer at close goes in; cash deposited at the bank comes out.
2. **Record a bank deposit** from the envelope (amount, date, note, receipt photo). It shows on the Cash Register page and is **automatically deducted** from the envelope.
3. Nothing about the drawer's own math changes — the drawer already hands over `retainedFloat` as tomorrow's opening float.

## 3. Concepts

- **Envelope addition** — derived, never stored: for each CLOSED shift with `retainedFloat != null`, `addition = (paymentSummary.cash.actual ?? paymentSummary.cash.expected) − retainedFloat`, floored at 0. (Same formula the daily report already uses for "Cash to bank".)
- **Envelope deposit** — new record (`EnvelopeDeposit`): cash taken from the envelope to the bank.
- **Envelope balance** = `openingBalance + Σ additions (closes after startedAt) − Σ live deposits (after startedAt)`.
- **Start point** — `Restaurant.settings.cashEnvelope = { startedAt, openingBalance }`, set once by the owner ("there is ₹X in the envelope right now"). Closes and deposits before `startedAt` are ignored, so history before the feature doesn't produce a fake balance.

## 4. Data

`EnvelopeDeposit` (new): `{ restaurantId, amount (>0, rounded to paise), depositedAt, note, receiptUrl, recordedBy { userId, name, role }, voided { isVoided, by, byName, at, reason } }`. Void, never delete. Index `{ restaurantId, depositedAt }`.

`Restaurant.settings.cashEnvelope: { startedAt: Date|null, openingBalance: Number (default 0) }`.

`Restaurant.flags.cashEnvelope` (default false) — per-outlet rollout; requires `dailyReportBankOut` (no retained float → no additions).

## 5. Money effects

| Event | Drawer | Envelope | Cash in hand (cash position) | Cash in bank |
|---|---|---|---|---|
| Close with float kept | unchanged (already) | + addition | unchanged (cash still in the business) | unchanged |
| Envelope deposit | unchanged | − amount | − amount | + amount |
| Void a deposit | unchanged | + amount back | + amount | − amount |

- A deposit is NOT an expense and NOT a withdrawal: it must not appear in P&L, expense totals, GST or the drawer close. It only moves cash in hand → bank in `computeCashPosition`, and shows in the daily report (extended) as "Deposited to bank today".
- Chain Cash tab: per-branch "Envelope" balance column (flag-on branches only).

## 6. API (outlet; under `/:rid/expenses/envelope/...` so the cash module permission covers it — same reason as supplier credit)

- `GET  /:rid/expenses/envelope` → `{ enabled, startedAt, openingBalance, balance, additions: [{ shiftId, closedAt, amount }], deposits: [...] }` (last 30 days of each by default; `?from&to`).
- `PUT  /:rid/expenses/envelope/start` `{ openingBalance, startedAt? }` — owner only; allowed until the first deposit exists (changing the start after deposits would rewrite history).
- `POST /:rid/expenses/envelope/deposits` `{ amount, depositedAt?, note, receiptUrl }` — owner/manager/cashier (expense access). Refused (400) when `amount > balance` ("The envelope only has ₹X") and when the envelope hasn't been started.
- `POST /:rid/expenses/envelope/deposits/:id/void` `{ reason }` — owner/manager.
- All gated by `flags.cashEnvelope` (404 when off).

## 7. Screens

- **Cash Register page** — new "Envelope" card beside Cash drawer / Online drawer: balance, "+ ₹710 from yesterday's close", last few deposits, **Deposit to bank** button (amount prefilled with the balance, date, note, receipt photo). First use: "Start the envelope" with the current amount.
- **Daily report** (extended) — lines "Cash to envelope (this close)" (already there as Cash to bank) and "Envelope balance after close", plus "Deposited to bank" when a deposit happened that day. PDF too ("Rs.").
- **Chain Finance → Cash** — "Envelope" column per branch + total.

## 8. Testing

Server: additions derived from closes (counted vs expected fallback, null retainedFloat ignored, before-startedAt ignored); deposit reduces balance; over-balance refused; void restores; cash position hand −/bank +; deposit absent from expensesSummary/P&L/drawer close; flag off → 404; start locked after first deposit. Client: Envelope card states (not started / balance / deposit sheet / error), daily report lines, chain column.

## 9. Decisions taken without the user (confirm or change)

1. Envelope additions are DERIVED from drawer closes (counted − float kept), not entered separately — 9 Teas already types the float at every close.
2. A bank deposit cannot exceed the envelope balance.
3. The envelope starts from an owner-entered opening balance; earlier history is ignored.
4. Deposits reduce cash in hand and increase cash in bank in the cash-position report; they are never expenses.
5. New per-outlet flag `cashEnvelope`, rolled out on Sip & Kush (test DB) first, then 9 Teas.
6. The three old "deposit" entries that mention the envelope are left as they are (they are real drawer pay-ins in the data; correcting them is a manual decision for 9 Teas).
