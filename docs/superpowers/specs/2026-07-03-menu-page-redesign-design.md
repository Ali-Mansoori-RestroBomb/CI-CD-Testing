# Menu Page Redesign — Design Spec

**Date:** 2026-07-03
**Surface:** `client/src/pages/owner/MenuManager.jsx` (Owner dashboard → Menu)
**Type:** Front-end-only redesign. **No backend / API / data-model changes.**

## 1. Goal & Motivation

The current Menu page is functional but utilitarian: a dense 7-column table for the
item list, a giant inline add/edit form that replaces the whole page, weak visual
hierarchy, and no category grouping. It doesn't scale visually to hundreds of items,
breaks down on tablet/phone, and reads as a raw admin table rather than a product an
owner enjoys using.

The redesign targets four owner-selected drivers, all in scope:

1. **Visual polish** — modern, on-brand, better hierarchy/spacing.
2. **Scannability** — browse/manage hundreds of items grouped by category.
3. **Faster editing** — editing shouldn't blow away the list; fewer clicks.
4. **Mobile/tablet** — owners manage menu on phones/tablets; must work small.

Non-goal: changing *what* the page can do. Every existing capability is preserved
(CSV import, Zomato sync, bulk-apply variants, fixed combos, modifier groups,
aggregator item-mapping wizard, daily stock, specials, service slots, stations,
Jain/Vegan flags, price variants, availability manual/auto + reset).

## 2. Chosen Direction

**Categorised visual card grid + right slide-over drawer for add/edit.**

- Items render as photo-forward **cards** in a responsive grid.
- Cards are grouped under **collapsible category sections** (sticky header with
  name + count + chevron; a global Collapse-all / Expand-all).
- Add/Edit opens in a **right slide-over drawer** over a scrim; the list stays
  mounted behind it. On mobile the drawer becomes a full-screen sheet.

Design idiom (from ui-ux-pro-max "Data-Dense Dashboard"): space-efficient grid,
strong filtering, hover highlighting, smooth filter transitions — applied within the
app's **existing** design tokens, not the skill's suggested restaurant palette.

## 3. Design System (reuse existing — do NOT introduce new tokens)

From `tailwind.config.js` / `client/src/index.css`:

- **Primary:** orange (`primary-50…900`, base `#f97316` / `600 #ea580c`).
- **Semantic:** `success` (green), `warning` (amber), `danger` (red), `surface-50/100`.
- **Font:** Inter (`font-sans`).
- **Radius/shadow:** `rounded-xl`, `shadow-card`, `shadow-card-hover`, `shadow-dropdown`.
- **Primitives:** `Card`, `Button` (primary/secondary/ghost; sm/default/lg),
  `Input`, `Badge` (success/warning/danger/info/neutral), `PageHeader`,
  `EmptyState`, `Skeleton`, `Alert`, inline SVG icons in `components/icons`.
- **Icons:** inline SVG only. **No emoji anywhere** (project rule).

New visual elements introduced (built from existing tokens, no new deps):

- **Toggle switch** — an accessible on/off switch (`role="switch"`, `aria-checked`)
  for availability. Green when on, gray when off; ~44px hit area.
- **Veg / non-veg dot** — the Indian convention square-in-square glyph: green border+dot
  for veg, red for non-veg. Rendered as a small inline SVG component.
- **Branded placeholder** — for image-less items: a soft category-tinted block showing
  the item's initial. Tint is derived deterministically from the category string so the
  same category always gets the same hue (a small hash → pick from a fixed pastel set
  built on existing palette hues). Subtle "Add photo" affordance on hover.

## 4. Component Decomposition

`MenuManager.jsx` (~1740 lines, one component) splits into a container + focused
children under a new `client/src/components/menu/` folder. The container keeps all
data fetching, filters, socket wiring, and CRUD handlers (the network layer is
unchanged); children are presentational and receive props/callbacks.

| File | Responsibility |
|------|----------------|
| `MenuManager.jsx` (container) | Data fetching, filter state, socket, CRUD handlers, drawer open/close state, renders toolbar + sections + drawer + modals |
| `components/menu/MenuToolbar.jsx` | Header actions (Preview, More ▾, Add item) + filter/search bar |
| `components/menu/CategorySection.jsx` | One collapsible category group: sticky header (name, count, chevron), grid of cards |
| `components/menu/MenuItemCard.jsx` | Single item card: image/placeholder, veg dot, name, price, tag pills, availability switch, kebab menu; click body → edit |
| `components/menu/MenuItemDrawer.jsx` | Slide-over add/edit form (the existing 4 sections), scrim, sticky footer |
| `components/menu/VegDot.jsx` | Veg / non-veg indicator SVG |
| `components/menu/AvailabilityToggle.jsx` | Accessible switch + Manual/Auto chip + Reset (when manual) |
| `components/menu/ItemPlaceholder.jsx` | Category-tinted initial placeholder |

Existing modals (Import CSV, Bulk-apply variants) and `ItemMappingWizard` remain,
rendered from the container. They can be lifted into `components/menu/` opportunistically
but that is optional and not required for this redesign.

State/handlers that move from the monolith to the container but keep identical logic:
`form`, `resetForm`, `handleSubmit`, `startEdit`, `handleDuplicate`, `handleDelete`
(3s confirm), `handleToggleAvailable`, `handleResetAvailability`, price-variant helpers,
modifier-group helpers, combo helpers, import/bulk helpers. **Payload shapes and
endpoints are unchanged.**

## 5. Layout Details

### 5.1 Toolbar (`MenuToolbar`)
- Title "Menu" + short description (existing `PageHeader`), right-aligned actions:
  `Preview menu` (link), `More ▾` (Download CSV template · Import CSV [if `csvImport`]
  · Apply variants to category), `+ Add item` (opens drawer in create mode).
- **Filter bar** below the header, in its own row: search input (name/description),
  Availability select (All/Available/Unavailable), Veg select (All/Veg/Non-veg),
  Category select (doubles as jump/filter). Right side: `Collapse all` / `Expand all`.
- Filters remain server-driven exactly as today (query params → `fetchItems`).
- **Mobile:** actions wrap; filter bar becomes a horizontally-comfortable stack —
  search full-width on its own line, selects in a wrapping row. No horizontal page scroll.

### 5.2 Category sections (`CategorySection`)
- Items are grouped client-side by `item.category` (preserving current server sort
  within each group; groups ordered by first appearance / existing category order).
- Each section: a **sticky** header (`top-0 z-10`, subtle blur/`bg-white/95`) showing
  category name, an item count pill, and a chevron. Clicking toggles collapse.
  Collapse state is per-section, held in the container (a `Set` of collapsed categories).
- When a category filter is active, only that section shows.
- Grid inside: `grid gap-3 sm:gap-4` with responsive columns
  `grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5`.

### 5.3 Item card (`MenuItemCard`)
Anatomy top→bottom:
- **Media** (`aspect-[4/3]`, `rounded-t-xl`): `<img loading="lazy">` with
  width/height reserved to avoid CLS, else `ItemPlaceholder`. Unavailable items get a
  dimmed media (`opacity-60`) + a small "Off" chip overlay.
- **Body** (`p-3`): row of `VegDot` + **name** (`font-semibold`, 2-line clamp);
  **price** (`text-primary-700 font-semibold`, tabular figures) — single `₹220` or
  variants `₹220 / ₹320` (first two shown, `+N` if more); a wrap of **tag pills**
  (Bestseller, Chef, Today's Special, LTO w/ date, Spice level, Combo) using `Badge`.
  Stock, when tracked: `12/20` or `SOLD OUT` (danger) chip.
- **Footer** (`px-3 pb-3 flex items-center justify-between`): `AvailabilityToggle`
  on the left; `⋮` kebab on the right.
- **Interactions:** clicking the card **body/media** opens the edit drawer. The toggle
  and kebab call `stopPropagation`. Card has `cursor-pointer`, `hover:shadow-card-hover`
  and a subtle `hover:-translate-y-0.5` lift (transform-only; respects reduced-motion).
- **Kebab menu:** Edit · Duplicate · Delete. Delete uses the existing two-step confirm
  (label flips to "Confirm?" for 3s). Menu closes on outside-click / Esc; is keyboard
  reachable.

### 5.4 Availability toggle (`AvailabilityToggle`)
- Accessible switch (`role="switch"`, `aria-checked`, `aria-label` incl. item name).
- Shows a small **Manual/Auto** chip. When `availabilityMode === 'manual'`, a `Reset`
  ghost action restores stock-based availability (existing endpoint).
- Optimistic feel is not required; keep current fetch-after-mutate. Live
  `menu:availability_changed` socket events continue to re-fetch and reflect on cards.

### 5.5 Add/Edit drawer (`MenuItemDrawer`)
- Right slide-over: `fixed inset-y-0 right-0 w-full max-w-xl` over a
  `bg-black/50` scrim (40–60% for legibility). Enters with a transform slide
  (~250ms ease-out; exit ~60–70% of that; both transform/opacity only).
- Header: "Add item" / "Edit · {name}" + close (X). Body scrolls; **sticky footer**
  with `Save`/`Add` + `Cancel`.
- Content = the **existing four sections**, unchanged in fields and logic:
  1. **Essentials** — category (datalist), name, description, pricing
     (single vs variants + template select + per-variant rows), image upload,
     Veg/Jain/Vegan, fixed-combo block (when `fixedCombos` + qsr).
  2. **Customization** (collapsible) — modifier groups (+ preparation link when
     `inventory`), spice level.
  3. **Visibility** (collapsible) — Today's Special / Chef / Limited-time (+ until
     date) / bestseller, sort order, service slots.
  4. **Kitchen** (collapsible) — prep time, course, station, daily stock,
     ingredients, allergens, taste profile, unavailable reason (edit only).
- Default-open sections keep the current segment-aware logic (cafe/qsr open
  Customization; restro/cloud open Kitchen).
- **Unsaved-changes guard:** if the form is dirty, closing via scrim/X/Esc asks to
  confirm discard (new, small safety win enabled by the drawer pattern).
- **Mobile:** drawer becomes a full-screen sheet (`max-w-full`), same content;
  sticky footer respects safe-area padding.
- Inputs use semantic types (`number`, `date`) so mobile keyboards are correct;
  required fields marked; errors surfaced via existing `Alert` (kept at top of drawer).

## 6. States

- **Loading:** skeleton **card grid** (a few placeholder cards) instead of the current
  stacked bars. Reserve card dimensions (no layout shift).
- **Empty (no items):** existing `EmptyState` + the Import/Zomato promo box, funneling
  into the drawer's create mode / import modal.
- **Filtered-empty:** "No items match" message with a clear-filters action.
- **Error:** existing `Alert` (page-level for list errors, drawer-level for form errors).

## 7. Accessibility & Interaction (ui-ux-pro-max checklist)

- Touch targets ≥44px (toggle, kebab, card actions); `cursor-pointer` on clickables.
- Visible focus rings (reuse `focus:ring-2 focus:ring-primary-500`) on cards, toggle,
  kebab items, drawer controls. Card is a real focusable/keyboard-activatable element.
- Color never the sole signal: availability = switch position **+** label; veg = dot
  **+** shape; sold-out = color **+** "SOLD OUT" text.
- Contrast ≥4.5:1 for text; price/labels tuned accordingly.
- Transitions 150–300ms, transform/opacity only; **`prefers-reduced-motion`** disables
  card lift, drawer slide (fallback to instant/opacity), and stagger.
- Optional entrance stagger for cards (30–50ms) — reduced-motion-gated; skip if it
  complicates virtualization.
- Kebab/drawer dismiss on Esc; drawer scrim click dismiss (with dirty-guard).
- `aria-live` on the page error alert.

## 8. Responsive Breakpoints

| Width | Grid cols | Notes |
|-------|-----------|-------|
| <640 (mobile) | 2 | Filter bar stacks; drawer = full-screen sheet; actions wrap |
| ≥768 (md) | 3 | |
| ≥1024 (lg) | 4 | Drawer `max-w-xl` slide-over |
| ≥1280 (xl) | 5 | Container `max-w-7xl` (existing) |

No horizontal page scroll at any width. Verified at 375 / 768 / 1024 / 1440.

## 9. Performance

- `loading="lazy"` + reserved `aspect-ratio` on card images (avoid CLS).
- Grouping/derived lists memoized (`useMemo`) so re-renders on toggle are cheap.
- Card list can grow large; **if** a single category exceeds ~50 rendered cards and
  scroll jank appears, consider list virtualization — deferred, not required for v1
  (call it out rather than silently capping).
- Drawer content mounts only when open.

## 10. Out of Scope / Deferred

- List/grid **view toggle** (grid only for v1; a compact list view could be a future
  option).
- Inline price editing on cards (explicitly dropped; doesn't fit price variants).
- Drag-to-reorder items/categories (sort order stays a numeric field in the drawer).
- Dark mode (app is light-mode today; tokens are dark-ready if pursued later).
- Any backend, schema, or endpoint change.

## 11. Acceptance Criteria

1. Menu items display as a categorised card grid; each category is collapsible with a
   count; Collapse-all/Expand-all works.
2. Image-less items show a category-tinted initial placeholder (deterministic hue).
3. Every existing filter (category, availability, veg, search) works as before.
4. Availability toggles on the card flip availability; Manual/Auto + Reset behave as
   today; socket `menu:availability_changed` still updates the grid live.
5. Kebab → Edit/Duplicate/Delete work; Delete keeps the 3s confirm; clicking a card
   body opens the edit drawer.
6. Add/Edit drawer creates/updates items with **identical payloads/endpoints**; all
   four sections and every field (variants, modifiers, combos, slots, stock, specials,
   allergens, etc.) function as before; dirty-close confirms discard.
7. CSV import, download template, bulk-apply variants, Zomato sync, and the aggregator
   mapping wizard remain reachable and functional.
8. Loading = skeleton card grid; empty and filtered-empty states present.
9. No emoji; inline SVG icons only. Existing tokens only (orange/Inter/rounded-xl).
10. Responsive with no horizontal scroll at 375/768/1024/1440; reduced-motion respected;
    touch targets ≥44px; focus rings visible.
11. `MenuManager.jsx` is decomposed into the container + `components/menu/*` children
    described in §4.
