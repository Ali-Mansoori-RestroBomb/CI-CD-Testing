# Daily register: auto-close at end of day + easier counting

**Date:** 2026-09-29
**Status:** Draft — awaiting review
**Scope:** inventory v2 Daily register only (`flags.inventoryV2` + `flags.dailyRegisterV2`). Legacy `DailyStock` is untouched.
**Parent spec:** `2026-08-06-inventory-redesign-design.md` §4.1, §4.2, §5.4. Slice-4 plan: `plans/2026-08-06-inventory-redesign-slice-4-daily-register.md` ("Missed registers").

## 1. Why

The owner's words: make the register "good and easy", and "auto close the day at the end of the day".

Today:

- The page is a single column of tall cards, one Count box each. Twenty ingredients means a lot of scrolling for twenty numbers.
- A heading reads "UNASSIGNED" when nobody has set locations, which is most outlets.
- "Close the day" is disabled until every due row is counted and every amber/red row has a reason. A register with 18 of 20 counted cannot be closed.
- If nobody closes it, `closeMissedRegisters` marks the day `missed` at 06:00 the next morning and **writes no stock**. Every count typed that day is kept on the document but never reaches stock.

Success looks like:

1. A count takes type, Enter, type, Enter, with no hunting.
2. Counts that were entered always reach stock, whether someone presses Close or not.
3. Nothing is guessed. An item nobody counted keeps its stock and stays due.
4. Every stock change is still one ledger row through `applyStockChange`, and the owner can undo the day with Reopen.

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | At end of day, an open register is **auto-closed by applying what was counted**. Uncounted rows keep their stock. | The owner asked for auto-close. Applying only real counts keeps the slice-4 principle ("an auto-submit would apply variance adjustments nobody verified"), because nothing unverified is applied: only numbers a person typed. |
| D2 | A day with **no counts at all** is still marked `missed` and moves no stock. | Nothing to apply. This is today's behaviour for this case. |
| D3 | A counted amber/red row with no reason gets `varianceReason: 'not_explained'`, and the register shows how many. | A person closing must still give reasons (accountability). The system cannot invent one, so it records that nobody did. |
| D4 | **Counts apply as a correction taken at the moment of counting, not as an overwrite at close.** Each count stores `countedAt` and `expectedAtCount`. Closing, manual or automatic, applies `delta = counted − expectedAtCount`. | See §3. Without this, auto-close hours after a count would wipe every sale made after it. |
| D5 | Auto-close time: **03:00 outlet time** on the day after the register's date, or `businessDayStart + 1h` if that is later. A register older than yesterday closes on the next sweep. | The current 06:00 grace exists because "a late shift closing at 01:00 is still counting the 14th" (`closeMissedRegisters.js`). 03:00 still covers a 01:00 close. It happens before a morning shift opens tomorrow's register, and it is earlier than 06:00 so owners see a closed day when they start. |
| D6 | The existing hourly sweep (`startMissedRegisterCron`, `:15`) runs the new close. There is no new cron. | One place decides the fate of an open register. |
| D7 | Owners and managers can close the day **with rows uncounted**, after a confirm. Cashiers must count every due row, as today. Reasons remain required for anyone closing by hand. | "Easy" should not mean anyone can skip the count. The people accountable for stock can. |
| D8 | Auto-closed registers are ordinary `submitted` registers with a system submission, so **Reopen works unchanged**. | Reopen already reverses exactly one submission's ledger rows by `submitId`. |
| D9 | Blind counting stays. The expected figure appears only after a count is saved. | Parent spec and handoff. |

## 3. The stale-count problem (D4)

Today `submitRegister` builds `expected = opening + purchases − theoretical` from `movementSince(openedAt)` **at submit time**, compares it with `counted`, and applies `{ set: counted }`.

That is correct when the count and the submit happen minutes apart. It is wrong when they don't. Example:

- 11:00: milk is counted at 10 L. At that moment the system expected 10.4 L, a real variance of −0.4.
- By 23:00, 6 L of milk has sold through recipes. Expected is now 4.4 L.
- A submit at 23:00 shows variance `10 − 4.4 = +5.6` (red, false), then **sets stock to 10 L**, erasing 6 L of sales.

With D4:

- **On PATCH:** when a row's `counted` becomes a number, store `countedAt = now` and `expectedAtCount` for that ingredient, computed with the same `movementSince(openedAt)` read the page already does. If the count is edited later, both are re-taken, since the latest count is the observation. If it is cleared (`null`), both clear.
- **Variance:** `counted − expectedAtCount`. The page, submit and auto-close all show the same figure, and it does not drift through the day.
- **Close:** each counted row contributes `{ ingredientId, delta: counted − expectedAtCount }` to one `applyStockChange` call. Stock ends at `current + variance`: the count's correction, plus every movement after the count, kept.
- **Old drafts** (entries with `counted` but no `expectedAtCount`, i.e. drafts in progress at deploy) fall back to today's rule: live expected, and `set`. There is no migration.

`applyStockChange` already accepts `delta` (`stockLedger.service.js`, "Resolve every change to a signed delta"). Reopen reverses by `referenceId = submitId`, so it undoes delta rows exactly as it undoes set rows.

## 4. Server changes

### 4.1 Model: `server/src/models/v2/DailyStock.js`

- `EntrySchema` gains `countedAt: Date|null` and `expectedAtCount: Number|null`.
- `VARIANCE_REASONS` gains `'not_explained'`. It is excluded from the reason picker, and PATCH refuses it from a client.
- `SubmissionSchema` gains `auto: Boolean` (default false). `by` stays empty for an auto submission.
- `DailyStockSchema` gains `autoClosedAt: Date|null` and `autoSummary: { applied, uncounted, notExplained }`.

### 4.2 One close routine: `server/src/services/v2/closeRegister.js` (new)

`closeRegister(doc, { by, auto, now })` holds today's `submitRegister` body after validation:

1. Build the body (`buildRegisterBody`).
2. Claim `draft → submitted` atomically and push a submission (`auto` flag).
3. Apply the counted rows as deltas (D4) through `applyStockChange` (`type: 'adjustment'`, `referenceType: 'daily_stock'`, `referenceId: submitId`). On a throw, release the claim, exactly as today.
4. Freeze the figures, set `lastCountedAt` **only on counted rows**, and, when `auto`, write `not_explained` on amber/red rows missing a reason, plus `autoClosedAt` and `autoSummary`.

`submitRegister` keeps its HTTP validation (D7 role rule, reasons required) and calls `closeRegister`. The auto path calls it directly. Both use the same claim, so a manual close and the sweep can never both apply a day. Whichever claims first wins; the other gets 409 or skips.

### 4.3 Sweep: `server/src/services/v2/closeMissedRegisters.js`

- `isDue(dateYmd, now, timeZone, closeHour)` replaces `isMissed`, with `closeHour` from D5 (per outlet: `settings.timezone`, `settings.businessDayStart`).
- For each due draft: if it has any counted row, run `closeRegister(doc, { auto: true })`. Otherwise mark it `missed`, as today.
- Errors are caught per register and logged; the next hourly run retries. Suspended outlets are skipped.
- The existing cron guard applies (primary or cron worker only, `DISABLE_CRONS`).

### 4.4 PATCH: `patchRegister`

- Writes `countedAt` and `expectedAtCount` alongside `counted` (§3), inside the same atomic, `status: 'draft'`-conditioned update.
- Refuses `varianceReason: 'not_explained'` from a client (400).

### 4.5 Submit: `submitRegister`

- Uncounted rows: owners and managers may close with uncounted rows only when the request sends `allowUncounted: true`, which the confirm dialog sends. Otherwise the current 400 "Still to count: …" stands. Cashiers always get the 400.
- Reasons: unchanged (400 if an amber/red counted row lacks one).

## 5. Page changes: `DailyRegisterV2.jsx`, `RegisterRow.jsx`, `RegisterSubmitBar.jsx`

- **Compact rows.** One line per ingredient: name (wraps to 2 lines max), then the Count box with its unit suffix, then a saved tick. There are two columns from `lg` up and one on phones. The "Not counted yet" subtitle goes; an empty box says it. After a count: "should be X" and the band pill on the same line, with the reason select below only for amber/red.
- **Enter moves to the next row's Count box** (next in display order; at the last one it moves to the Close button). The numeric keypad is kept (`inputMode="decimal"`).
- **Location headings** show only when the due rows span more than one location. `unassigned` is labelled "No location".
- **Filter chips:** All · To count · Needs reason · Done, with counts, plus a search box that matches names. Filters change what is shown, never what is due or counted.
- **Header card:** "12 of 20 counted" plus the progress bar (kept), and one line: "Closes automatically at 3:00 am — everything counted by then is applied." The time comes from the server (D5) in the GET body as `autoCloseAt`.
- **Close the day** is enabled whenever at least one row is counted.
  - Rows need a reason: the button scrolls to the first such row, focuses its select and switches the filter to "Needs reason". It never closes with a missing reason by hand.
  - Rows uncounted, owner or manager: confirm dialog "5 not counted — they keep their current stock and stay due tomorrow. Close anyway?" Then submit with `allowUncounted`.
  - Rows uncounted, cashier: the hint says who can close it ("An owner or manager can close with items uncounted"), and the button jumps to the first uncounted row.
- **Closed by the system:** a pill "Closed automatically at 3:00 am". Below it: "12 applied · 5 not counted · 3 not explained", with each figure a filter. Rows with `not_explained` show "Not explained" in place of a reason. Reopen for owners, unchanged.
- **Stale tab.** The page re-reads the outlet date on `visibilitychange`/focus and once a minute. When the date has moved on, it loads the new day and shows "Moved to today's register — yesterday's closes automatically." Today it stays on the old date until a reload.
- No emoji; inline SVG only.

## 6. Out of scope

- Legacy `DailyStock` and its page.
- Notifications about an auto-close (WhatsApp or push). The existing 22:30 reminder stays as is. It could later say "closes automatically at 3:00 am" if wanted.
- Changing cadence rules, variance bands, or blind counting.
- Finding 12 (submit racing reopen) stays a rollout gate on `dailyRegisterV2` as documented in `requireDailyRegisterV2.js`. This work does not close it. It adds a second caller of the same claim, which needs no new lock.

## 7. Testing

Server (`node --test`, `mongodb-memory-server`; every case asserts `verifyLedgerInvariant(rid).ok`):

1. **Auto-close with mixed rows:**
   - The counted rows apply as deltas.
   - The uncounted rows keep stock and `lastCountedAt`.
   - Amber/red rows without a reason get `not_explained`.
   - `autoSummary` is right.
   - The submission has `auto: true`.
2. **An empty day** becomes `missed`, with no ledger rows.
3. **A stale count keeps sales:** count at T1, then consumption after T1, then close. Stock equals current + variance, and variance equals `counted − expectedAtCount`.
4. **A re-edited count** re-takes `countedAt` and `expectedAtCount`. A cleared count clears both.
5. **Close time:**
   - Not due before 03:00 the next day.
   - Due at 03:00.
   - With `businessDayStart` 04:00, due at 05:00.
   - Older than yesterday: due immediately.
6. **Race:** a manual submit and the sweep on the same draft. Exactly one wins, and one set of ledger rows is written.
7. **Reopen of an auto-closed day** reverses exactly its rows, and the register is `draft` again.
8. **Manual partial close:**
   - An owner or manager with `allowUncounted` closes it.
   - A cashier gets 400.
   - A missing reason still gets 400.
   - A client sending `not_explained` gets 400.
9. **Old draft without `expectedAtCount`** submits with today's `set` behaviour.

Client (Vitest):

- Enter moves focus to the next row.
- The filters and search narrow the list without changing counts.
- The location heading is hidden for a single location.
- The Close button covers all three branches: reason jump, owner confirm, cashier hint.
- The auto-closed summary renders and its filters work.
- The date rolls over on focus.

## 8. Rollout

- Behind the existing `dailyRegisterV2` flag, which is off everywhere. No new flag and no migration.
- Test on Sip & Kush in `restrobomb_test` first.
- The sweep runs in dev only when crons are enabled. Tests call `closeMissedRegisters({ now })` directly.
- The inventory v2 owner reviews §3 and §4 before build, since they change how the register applies counts.
