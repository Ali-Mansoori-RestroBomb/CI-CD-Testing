# Operations — reminders, compliance and templates

**Date:** 2026-08-15
**Status:** Approved (design), not implemented
**Branch:** `chain-product`
**Follows:** `2026-08-12-restaurant-operations-design.md` (slice 1) and
`2026-08-14-ops-categories-and-builder-ux-design.md` (categories + builder UX)

---

## Why

The checklist works. Nothing chases it, nothing reports on it, and an owner starts from
three templates.

Competitive read (Petpooja Tasks, ₹7,080/yr, 150+ templates, AI photo verification,
geofencing, dependent workflows, WhatsApp alerts on assign/deadline/overdue/complete,
per-staff and per-branch analytics): on a feature grid we currently read as *Petpooja
minus*. The one row that is ours is **auto-satisfy** — half the sheet ticks itself because
we are the POS and they are not. Their product is sold to manufacturing and healthcare
too, so it cannot know a stock submit happened.

This spec closes the three gaps that account for most of the remaining distance, and none
of them needs AI or geofencing.

**A checklist nobody is reminded about dies in week three.** That is the real reason
reminders come first.

---

## What already exists — and why this is smaller than it looks

The push pipeline is **fully built at both ends and connected to nothing in the middle**:

| Piece | State |
|---|---|
| `OwnerPushSubscription` model — keyed `restaurantId` + `userId` + `role`, unique on endpoint | exists |
| `POST /restaurants/:rid/staff/push-subscribe` / `push-unsubscribe` | exists |
| `saveOwnerPushSubscription` / `removeOwnerPushSubscriptionsForUser` | exists |
| `client/src/utils/ownerPush.js` — VAPID subscribe, posts with role | exists, **called by nothing** |
| `client/src/sw.js` — `push` and `notificationclick` handlers | exists |
| **A send path** — anything that reads `OwnerPushSubscription` to deliver | **does not exist** |

So today: zero staff are registered, and nothing could reach them if they were.

---

## 1 · Registration

**Push is the staff channel.** It is free, instant, unlimited, already plumbed, and carries
no ban risk.

- **On login, a staff member without a live subscription sees a one-line prompt** — *"Turn
  on alerts so you don't miss your tasks"* — with an Enable button that calls the existing
  helper. Dismissible, and it reappears next login until enabled: the point is coverage,
  and a prompt that gives up after one refusal will not get it.
- **The owner gets a roster** on the Ops page: every staff member, whether alerts are on,
  and when the device last checked in. Without this the owner cannot chase the three people
  who never enabled it, and coverage silently stalls at 60%.
- **A dead endpoint is pruned on send.** Web Push returns `410 Gone` for an unsubscribed
  browser; that subscription is deleted rather than retried forever. Without this the
  roster lies within a month, as staff change phones.
- One person may have several devices. All of them get the message; the roster counts the
  person once and shows the device count.

---

## 2 · Section due times

Reminders need a clock, and tasks have none. **The time goes on the section**, not the
task: an owner sets *Opening = 08:00*, *Closing = 22:30* once, and every task in that
section inherits it. It matches how they already describe the day, it keeps the task row at
the two fields the last slice worked to get it down to, and one edit re-times a whole
group.

```js
categories: [{ key, label, order, dueTime: 'HH:MM' | null }]
```

- `dueTime` is **IST, business-day scoped** — the same business date the run uses, so an
  outlet with `businessDayStart: '03:00'` behaves correctly for a closing section at 00:30.
- **`null` means never chased.** That is the default and the migration value, so no existing
  section starts nagging anybody the day this ships.
- Overdue is `dueTime + graceMinutes`, with `graceMinutes` a per-restaurant setting
  defaulting to **30**. Per-section grace is not worth a field until someone asks.

---

## 3 · The reminder engine

A cron every **5 minutes** per active outlet with `flags.ops`. For each of today's runs:

| Moment | Who | Channel |
|---|---|---|
| Section `dueTime` reached, tasks still pending | the pending tasks' assignees | push |
| `dueTime + grace` passed, still pending | same, plus the manager | push |
| Day close, anything still pending | owner | WhatsApp |
| End of day, always | owner | WhatsApp — the daily summary |

**Rules that keep it from becoming noise, which is how these features die:**

- **One notification per person per section per moment.** Fan-in: a supervisor with six
  pending opening tasks gets *one* message naming the count, not six.
- **Idempotent.** Every send is recorded on the run (`remindersSent: [{ categoryKey, kind,
  at }]`), checked before sending. A cron that reruns, or two app instances, must not
  double-notify. This is the same discipline `materialiseRun` already uses.
- **`autoSource` tasks are never chased.** They cannot be hand-ticked — the server refuses
  it — so a reminder to a person about one is an instruction they cannot follow.
- **No run today, no reminders.** An outlet closed on a Tuesday gets silence.
- **Nothing outside the business day.** A section whose `dueTime` has not arrived is not a
  backlog.
- **A person with no subscription is skipped silently**, and shows as un-enrolled on the
  owner's roster. Their tasks are not escalated to the manager as if they had ignored
  something.

### Why the owner's messages are WhatsApp and the staff's are not

`antiBanPolicy.js` caps a mature number at **300 sends/day**, **60/hour**, with an 8–45s
forced gap; a new number is capped at **10/day for 14 days**, then ramps over 21. That
budget is already shared with e-bills (one per bill), the daily Pulse and the advisor
brief. Twelve staff × four moments would be ~48 sends/day of it — for messages push
delivers free.

Two owner messages a day is affordable and is the half an owner actually reads.

> **Finding to resolve during implementation.** Quiet hours are `quietStartHour: 22,
> quietEndHour: 8` compared against **`getUTCHours()`** — that is 03:30–13:30 IST, so the
> entire Indian morning is inside quiet hours. Any owner message before 1:30pm IST is
> currently suppressed. The end-of-day summary lands after it and is unaffected; a morning
> digest would not be. Confirm whether the comparison is intended as UTC or is a latent
> bug, and schedule accordingly rather than working around it silently.

---

## 4 · The compliance report

`GET /restaurants/:rid/ops/report?from=YYYY-MM-DD&to=YYYY-MM-DD`, one `$facet` aggregation
over `OpsRun` entries, rendered as a **Report** tab beside Today and Build. Four answers:

1. **Who is skipping what** — per person: completion rate over the range, and their three
   most-missed tasks. The reason an owner opens this.
2. **Which tasks fail most** — per task: completion rate. Surfaces a line that is
   unrealistic or scheduled wrong, rather than a person who is slacking. Reading only #1
   blames people for a badly written checklist.
3. **Day-by-day trend** — completion percentage per day, so drift shows before it hardens,
   and so a conversation's effect is visible.
4. **Photo proof gallery** — every photo in the range by task and date, so the opening
   photos an owner asked for can actually be reviewed rather than opened one day at a time.

**Counting rules, because they decide whether the number is honest:**

- **Auto-satisfied entries count as done**, and are marked as such. They were done; a person
  simply did not do them.
- **A person's rate counts only tasks assigned to them** — by name, or by a role they hold.
  A role-assigned task nobody ticked counts against the role, and appears under "unclaimed"
  rather than being silently dropped.
- **Denominator is entries materialised**, not tasks defined. A task whose recurrence
  excluded a day was never owed that day.
- Range defaults to the last 30 days and is capped at 90 — beyond that this needs
  pre-aggregation, and pretending otherwise ships a screen that times out.

---

## 5 · Templates

**Both halves.** A curated shipped set, and outlets saving their own.

### Shipped

One per segment, written against how that segment actually runs, `segment` already being on
the restaurant record so the right one surfaces first:

- **Cafe** — the existing `cafe-daily`
- **QSR** — speed-of-service, fryer and holding checks, peak-hour readiness
- **Cloud kitchen** — packaging, aggregator readiness, dispatch accuracy
- **Fine dine / restro** — service standards, linen, reservations, bar
- **Full day** — the 14-row sheet a real customer runs (kept)
- **Closing routine** — the short one (kept)

Every template's tasks stay **provably fireable** and wire the four reachable signals where
they apply. `aggregator_live` stays unused until an outlet has `aggregatorSync`.

### Saved

`OpsTemplate { restaurantId, name, blurb, categories, tasks, createdBy, createdAt }` —
*Save as template* on a process, and saved templates appear in the picker beside the
shipped ones.

This is deliberately the same shape as the shipped templates, because it is also the
mechanism the chain roll-up needs later: pushing one standard to every branch is
"apply this template to these outlets", not a second concept.

---

## Testing

- **Reminders:** a section past due with pending tasks notifies exactly the assignees, once;
  a rerun of the cron sends nothing; six pending tasks produce one message, not six; an
  `autoSource` task is never chased; a closed day is silent; a person with no subscription
  is skipped and not escalated; a `410` prunes the subscription.
- **Due times:** `null` never chases; an outlet with `businessDayStart: '03:00'` handles a
  00:30 closing section correctly; grace is respected.
- **Report:** auto-satisfied counts as done and is labelled; a role-assigned task nobody
  ticked lands in "unclaimed" rather than vanishing; the denominator excludes days a
  recurrence skipped; the 90-day cap is enforced.
- **Templates:** every task in every template fires on some real date, checked against the
  **real** `appliesOn`; every task points at one of its own sections; a saved template
  round-trips and cannot carry another outlet's ids.

Every new guard is bite-tested — reverted, watched fail, restored. Twenty-one tests on this
branch have turned out to assert nothing, several of them found by exactly this practice.

---

## Suggested plan division

Three plans, in this order. Each ships something usable on its own.

1. **Reminders** — registration prompt + roster, `dueTime` on sections, the cron, push
   fan-in and idempotency, owner WhatsApp digest and escalation. *The one that matters; it
   is what makes the checklist stick.*
2. **Compliance report** — the aggregation, the Report tab, the four views.
3. **Templates** — three new segment templates, `OpsTemplate`, save-as-template, picker
   merge.

---

## Out of scope

AI photo verification, geofencing, dependent workflows, multi-language, per-task due times,
SMS or email channels, and the chain roll-up of any of this. Named because each was
considered and deferred, not because it was forgotten — AI verification and geofencing in
particular are the two Petpooja features we are choosing not to match.
