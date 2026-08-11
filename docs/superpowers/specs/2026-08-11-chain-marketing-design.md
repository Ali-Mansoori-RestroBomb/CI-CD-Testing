# Chain Marketing — design

**Date:** 2026-08-11
**Branch:** `chain-product`
**Follows:** the three chain slices already on this branch — [C-suite roles](./2026-08-10-chain-csuite-roles-design.md), [Team self-serve](./2026-08-10-chain-team-self-serve-design.md), [audit history](./2026-08-11-chain-audit-history-design.md).

## 1. Why

The CMO preset grants the Marketing Kit — but the Kit is a **per-branch** surface (`/api/v1/restaurants/:rid/marketing/*`), and there are **zero** chain-level marketing routes. So a CMO signs in to the chain console, sees Offers and Reports, and to do any actual marketing must enter a branch, work, return, enter the next branch, and repeat the same task once per outlet.

For a three-branch chain that is three times the work and three chances to do it inconsistently. The console exists so the chain is one thing; marketing is the area where that promise currently breaks.

## 2. The Kit does not mean one thing at chain level

This is the heart of the design, and getting it wrong would produce a surface that lies. The Kit's 25 routes fall into three groups:

| Group | Areas | What "chain-level" means |
|---|---|---|
| **Aggregate** | reviews, stats, attribution, catering leads | One feed or one number across all branches, every row tagged with its branch |
| **Fan-out** | broadcasts, content calendar, events, specials | Compose once, choose branches explicitly, write to each |
| **Per-branch by nature** | Google account link, Kit settings, QR PDFs | **Status only**, with a link into that branch |

The third group is not a limitation we chose. **A Google Business listing belongs to one physical location** — that is Google's model, not ours. A chain-level "Connect Google" would have to ask which branch anyway, so it is more honest to show which branches are connected and send the CMO into the one that is not.

The cost of that honesty is real and accepted: connecting Google stays a two-click detour. The alternative — pretending it is chain-level — would produce a screen whose most important control silently means "one branch".

## 3. Server

New routes under `/api/v1/group/marketing/*`, built on **`forEachBranch`** (`services/groupFanout.js`) — the same helper the chain reports already use. Reusing it matters for three reasons beyond DRY:

- it already returns `{ restaurantId, name, city, access, value | error | skipped }` per branch, which is exactly the shape an aggregate view needs;
- it already runs branches concurrently and turns a single branch's failure into `{ error }` rather than failing the whole request — one broken branch must not blank the chain feed;
- **it already has a `writesOnly` mode that skips view-only branches** and reports them as `{ skipped: 'view-only' }`. A chain broadcast must not write to a branch the chain only has read access to, and that rule is already implemented and tested.

### Reads

Fan out, merge, tag each row with its branch, and surface per-branch failure rather than hiding it. A branch that errors appears in the response as an error, so the UI can say "Bandra could not be reached" instead of quietly showing 2 branches' reviews as if that were all of them.

### Writes

Take an explicit `restaurantIds[]` and **refuse an empty array with a 400**. A broadcast addressed to nobody is a mistake, not a no-op, and returning 200 for it would let a UI bug look like a successful send.

Writes run through `forEachBranch(group, fn, { writesOnly: true })`, so a view-only branch is skipped by the layer that already knows the rule. The response reports per branch: sent, skipped (view-only), or failed. **A partial send is reported as a partial send** — never rolled up into one success.

### Per-branch status

One endpoint returning, per branch: Google connected or not, last sync, review count, whether Kit settings have been configured. This is what makes the "not linked" state visible instead of looking like a branch with no reviews.

## 4. Permissions

`marketing` becomes a new area in `GROUP_MODULES` with segments mirroring the Kit — `reviews`, `campaigns`, `content`, `events`, `leads`, `status` — plus a separate **`broadcast` action key**.

Splitting the broadcast out is deliberate, and follows the precedent already set by `finance:approve`: **reading the review feed and messaging 2,500 customers are not the same power.** A marketing analyst can have the feed without the ability to send. Rolling them into one tick would mean the only way to let someone read reviews is to let them message every customer in the chain.

The CMO preset gains `marketing`, `marketing:broadcast` and the segment keys. Their existing per-branch Kit grants are unchanged — entering a branch still works exactly as now.

## 5. Client

A **Marketing** section in the chain console, owner-and-CMO visible via the normal tick rules (not owner-only — this is delegable work, unlike member management).

The compose screen for a broadcast:
- **no branches pre-selected**;
- a live **"Reaching N customers"** count that updates as branches are ticked;
- the confirm step names the branches and repeats the number.

A WhatsApp send cannot be recalled, so the number belongs in front of the person at the moment they commit — not on a settings page they visited last week. "Select all" stays one click away; it is a decision made, not one inherited.

View-only branches appear in the picker as **disabled with the reason shown**, rather than silently missing. A CMO who cannot find Bandra in the list should learn why, not conclude the software is broken.

## 6. Phasing

Two slices, because the halves carry different risk:

**Slice 1 — read and status.** Aggregate reviews, stats, catering leads, and the per-branch Google/settings status board. Useful on its own, and contains no irreversible action.

**Slice 2 — fan-out writes.** Broadcasts, content calendar, events, with the branch picker and reach count.

Each gets its own plan and its own review. Slice 1 landing first also means the aggregate read path is proven before anything writes through it.

## 7. Testing

The properties worth asserting, because each is a way this feature could lie:

- **A view-only branch is never written to** by any chain-level write, and is reported as skipped rather than omitted.
- **An empty `restaurantIds[]` is a 400**, not a silent success.
- **A partial send reports partially** — two sent, one failed must not render as "sent".
- **One failing branch does not blank the aggregate** — the other branches' data still returns, with the failure named.
- **Tenant isolation**: chain A's marketing surface never reaches chain B's branches, through any parameter.
- **`marketing` without `marketing:broadcast` cannot send** — the split is the point, so it gets a direct test.

## 8. Deployment

No migration. New routes are additive; the new permission keys are additive and absent from every existing member, so nobody gains anything until the owner grants it. Existing per-branch Kit behaviour is untouched.

## 9. Open question

**Does a chain content plan need per-branch overrides?** Scheduling one post across three branches is the common case, but a branch running a local festival offer may want to vary it. Out of scope for both slices above; worth revisiting once a real chain has used the content calendar, rather than designed for speculatively now.
