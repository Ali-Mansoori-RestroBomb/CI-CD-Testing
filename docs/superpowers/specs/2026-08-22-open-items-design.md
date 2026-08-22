# Open items on Fast POS

**Status:** design, not built
**Outlet:** Jalaram Kathiyawadi first, flag-gated
**Date:** 2026-08-22

## The ask

The owner saw this in Petpooja: on the billing screen you type `open`, a popup
appears, you type a name and a price — "Wafer, 20" — and it goes on the bill as a
line. Later somebody reconciles it against the real menu.

The need is ordinary: a shop sells things that are not on the menu card. Packaged
wafers, a cold drink brand, a one-off sweet box. Today the cashier either rings up
the nearest wrong dish or takes cash outside the system, and both corrupt the day's
numbers.

## What already exists

More than expected, but in the wrong place.

`createOrder` — the UNAUTHENTICATED diner endpoint — used to accept a line with a
name and a price and no `menuItemId`, and priced it from the request body. That was
a security hole, removed in `c8de038b`: any diner could order any dish at any price.
It is gone and must not come back on that endpoint.

`createManualOrder` — the authenticated staff endpoint the POS actually punches
through — has **no** such branch. So the capability existed exactly where it was
dangerous and is missing where it is wanted.

`Order.items[]` already models it: `menuItemId` is optional, `name`, `price` and
`quantity` are all on the line. Bills, KOTs and the settle sheet render from the
line, not from the MenuItem, so an open line prints correctly with no change.

There is also an ad-hoc input in `OrderScreen` and `ItemGridCart`, but it pushes to
`charges[]` — a bill-level charge. A charge has no quantity, never reaches the
kitchen as a dish, and does not appear in item sales. It is not this feature and
should be left alone.

## Design

### Flag and permission

`flags.openItems`, default false, Jalaram first. Superadmin `FLAG_WHITELIST` +
`FlagsCard`.

Role: owner and manager by default, configurable via
`settings.fastPos.openItemRoles`. A free-text price field is the classic POS theft
vector — a cashier can ring ₹500 of food as "Misc ₹50" and pocket the difference —
which is why Square and Toast both gate and log it. Defaulting it to cashier would
be handing that out silently.

### Entry point

Two ways in, both from the search box already in `OrderScreen`:

1. Typing `open` (exact, case-insensitive) offers the action. This is what the
   owner saw and asked for.
2. **Better, and the one that will actually get used:** when a search returns zero
   results, offer `Add "wafer" as an open item` with the typed text pre-filled as
   the name. That is the exact moment the cashier discovers the dish is missing —
   it saves clearing the box and retyping.

Jalaram has zero menu items containing "open", so the keyword is safe there. Thirteen
items platform-wide do contain it, so the match must be on the whole query, never a
substring, and the affordance must never replace a real result.

### The modal

Name (required, ≤120 chars), price (required, > 0), quantity (1–99).

Price must be > 0. A zero-priced open line is either a mistake or a giveaway
someone is hiding; comps belong in the discount flow, which is already audited.

### The cart line

`{ menuItemId: null, name, price, quantity, isOpenItem: true }`

`isOpenItem` is a new flag on `OrderItemSchema`. It could be inferred from a null
`menuItemId`, but aggregator lines are also null there — the two need telling apart
for reporting, and inferring it would silently sweep unmapped Swiggy items into the
reconciliation queue.

### Server

Add the branch to `createManualOrder`, gated on the flag and the role, priced from
the request (staff are authenticated and accountable — that is the whole difference
from the diner endpoint). Record an `OrderAudit` entry naming who added it.

**No stock deduction.** An open item has no recipe, so there is nothing to deduct.
Inventory drifts until the item is reconciled and becomes a real MenuItem with a
recipe. Say this plainly in the UI rather than pretending otherwise.

## Phase 2 — reconciliation, sketched

Deliberately NOT part of phase 1. Build it after a week of real use, when it is
clear what actually gets typed. The guess is that it will be five recurring things
that simply want adding to the menu once.

The important constraint: **reconciliation must not touch money.** By the time
anyone looks, the bill is settled and the diner has gone. It is reporting and menu
hygiene, not accounting.

- A list of open lines, on the daily report and a small screen
- `Create menu item from this` — name and price pre-filled, pick a category
- `Map to existing item` — backfill `menuItemId` on historical lines so item sales
  reports attribute them correctly

No retroactive stock deduction. `StockLog` is append-only by design and rewriting
history would corrupt every report built on it. Once the dish is real and has a
recipe, future sales deduct normally.

## Not doing

- Open items on the customer PWA. Diners must never name a price — see `c8de038b`.
- Reusing `charges[]`. Different thing, already exists, leave it.
- Retro-pricing settled bills.

## Open questions

1. Should an open item print to the kitchen at all? A packaged wafer needs no
   cooking. Suggest a "no KOT" tick in the modal, defaulting to no ticket.
2. GST: open items currently inherit the restaurant rate. For a packaged good sold
   at MRP that may be wrong. Needs the owner's answer before Jalaram goes live,
   since their menu is GST-exclusive at 5%.
