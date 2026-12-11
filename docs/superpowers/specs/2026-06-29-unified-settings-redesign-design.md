# Unified Settings Redesign — Design Spec

**Date:** 2026-06-29 · `[client]` Replace the 1233-line single-scroll `SettingsPage` (plus the 3 separate settings routes) with **one unified two-pane settings home**: a left category rail (8 categories + search) and a content pane that renders the existing setting components. Absorbs the Kitchen, Payment, and Upsell settings pages. No settings logic is rewritten — this is a shell + information-architecture + routing change.

---

## Why / Problem
Today: `SettingsPage.jsx` is a single narrow (`max-w-2xl`) vertical scroll of ~15 stacked cards with no navigation, no grouping, and a top-only save banner (saving a bottom section shows the confirmation off-screen). Three more settings areas live on separate routes (`KitchenSettings`, `PaymentSettingsPage`, `UpsellSettingsPage`), so settings are fragmented. Finding any setting means scrolling or route-hunting.

## Goals
- One **two-pane** settings home: left rail (categories + search) → right content pane.
- **8 categories**, deep-linkable (`/settings/:category`).
- **Absorb** Kitchen / Payment / Upsell into categories; old routes redirect.
- **Reuse every existing setting component as-is** (no rewrite of setting logic/saves).
- **Inline save feedback** anchored to the content pane (not a page-top banner).
- **Search** the rail (filter categories + setting names).
- **Nothing dropped** — every current setting maps to a category (exhaustive table below).
- Preserve all segment/plan **gating**; empty categories hide.
- Responsive: panes collapse to a list→detail flow on mobile.

## Non-Goals
- No change to any setting's own logic, fields, API calls, or save behavior (the components are reused verbatim).
- No new settings (only relocation + the shell).
- No server change (client-only).

---

## Architecture

A **data-driven category registry** drives the rail and the panes, so the structure is declarative, complete, and testable.

`client/src/pages/owner/settings/settingsCategories.jsx` (new) — an array of categories:
```
{
  id: 'billing',                         // url segment
  label: 'Billing & charges',
  icon: <inline SVG>,
  gate: (restaurant) => boolean,         // visibility (segment/plan); default () => true
  sections: [
    { id, label, gate?, render: ({ restaurant, refetch, notify }) => <JSX> }
  ]
}
```
- `render` returns the existing component(s) for that section (e.g. `<ChargesSettings restaurant={restaurant} onSaved={refetch} />`). `notify(type, msg)` shows the inline pane toast.
- A category is hidden when its `gate` is false OR all its sections' gates are false.

**Shell components** (`client/src/pages/owner/settings/`):
- `SettingsLayout.jsx` — the two-pane frame. Left `SettingsRail`, right `SettingsContent` for the active category; reads `:category` from the route (default first visible). Owns the inline toast state passed down as `notify`.
- `SettingsRail.jsx` — search box + the list of visible categories (active highlighted); on mobile it's the first screen.
- `SettingsContent.jsx` — renders the active category's visible sections (each in a titled card), plus the pane-anchored toast.
- `SettingsSearch` (inside the rail) — filters categories + section labels by query; selecting a result navigates to that category and scrolls/flashes the section.

**Routing** (`App.jsx`):
- `/settings` → `SettingsLayout` (defaults to the first visible category).
- `/settings/:category` → same, with that category active (deep-link; unknown/hidden category → redirect to default).
- `/kitchen-settings` → `<Navigate to="/settings/kitchen" replace />`; `/payment-settings` → `/settings/billing` (payment section anchored); `/upsell-settings` → `/settings/ordering`. (Confirm the actual current paths in `App.jsx` and redirect each.)
- Sidebar nav: the separate Kitchen/Payment/Upsell settings links collapse into the single **Settings** entry. (Update `OwnerLayout`/sidebar nav config.)

**Save / feedback:** sections keep their own save buttons + logic (the components self-save). The shell provides `notify` so a section's success/error renders as a small toast anchored to the content pane (top-right of the pane), replacing the page-top `Alert`. `refetch` (the existing restaurant refetch) is threaded through unchanged.

**Mobile (< md):** rail is the first view (category list + search). Tapping a category pushes the content full-width with a back arrow to the list. (CSS/state toggle — no separate routes needed beyond `:category`.)

---

## Categories & Exhaustive Migration Table

Every current setting → its new home. ★ = absorbed from a separate route. `(gate)` = conditionally shown.

| # | Category | Section | Current source | Gate |
|---|----------|---------|----------------|------|
| 1 | **General** | Business type (read-only) | SettingsPage "Business type" | — |
| 1 | General | Operating hours | `OperatingHoursSettings` | — |
| 1 | General | QSR / Counter mode (counter link, kiosk link) | SettingsPage "QSR / Counter settings" | segment=qsr |
| 2 | **Ordering & service** | Dine-in table sessions (idle timeout) | SettingsPage "Dine-in table sessions" | — |
| 2 | Ordering | PWA order approval (`pwaOrderApproval`) | SettingsPage (in table-sessions card) | — |
| 2 | Ordering | Upsell ★ | `UpsellSettingsPage` (whole page) | plan: `upsell` if gated |
| 3 | **Fast POS** | Enable Fast POS / capture customer / show images | SettingsPage "Fast POS" (`fastPos.captureCustomer`, `fastPos.showImages`) | plan: `fastPos` |
| 3 | Fast POS | Category colours | `CategoryColorsSettings` | plan: `fastPos` |
| 3 | Fast POS | Discount presets | `DiscountPresetsSettings` | plan: `fastPos` |
| 3 | Fast POS | UPI payment (POS QR) | `UpiQrSettings` | plan: `fastPos` |
| 3 | Fast POS | Receipt designer | `ReceiptDesigner` | plan: `fastPos` |
| 3 | Fast POS | Keyboard shortcuts | `FastKeysSettings` | plan: `fastPos` |
| 4 | **Kitchen & printing** | KOT settings | `KotSettings` | — |
| 4 | Kitchen | Printer mode | `PrinterModeSelector` | — |
| 4 | Kitchen | Smart KOT Rail ★ | `KitchenSettings` page | — |
| 4 | Kitchen | Enable takeaway ★ | `KitchenSettings` page | — |
| 5 | **Billing & charges** | Charges & bill layout | `ChargesSettings` | — |
| 5 | Billing | Zone pricing (AC markup) | SettingsPage "Zone pricing" | — |
| 5 | Billing | Payment / online gateways ★ | `PaymentSettingsPage` (whole page) | plan if gated |
| 6 | **Delivery** | Delivery area (radius / pincodes) | SettingsPage "Delivery area" | `deliveryEnabled` or segment=cloud_kitchen |
| 6 | Delivery | Delivery charge & ETA (buffer, speed) | SettingsPage "Delivery area" | same |
| 7 | **Notifications** | Per-type alerts & sounds (+ mute, re-alert) | `NotificationSettings` | — |
| 7 | Notifications | Browser push (enable / add-to-home) | SettingsPage "Notifications" (push subscribe) | plan: `push` |
| 8 | **Account & plan** | Current plan | SettingsPage "Current plan" | — |
| 8 | Account | Loyalty program | `LoyaltySettings` | — |
| 8 | Account | Active sessions / devices | SettingsPage `ActiveSessions` | — |

(Note: `KitchenSettings`'s own "Business type" card is a duplicate of General's and is dropped in favor of the single General one.)

---

## Components touched

**Create:** `settings/SettingsLayout.jsx`, `settings/SettingsRail.jsx`, `settings/SettingsContent.jsx`, `settings/settingsCategories.jsx` (registry), `settings/useSettingsToast.js` (inline pane toast).
**Modify:** `App.jsx` (routes + redirects), `OwnerLayout.jsx`/sidebar nav config (collapse the 3 links into one), and a thin extraction of the inline bits currently living directly in `SettingsPage.jsx` (Business type, Operating-hours wrapper, QSR/counter, Fast-POS toggles, table-sessions/PWA-approval, Delivery, Browser-push, Active sessions, Zone pricing, Current plan) into small section components the registry can render.
**Reuse verbatim:** `ChargesSettings`, `CategoryColorsSettings`, `DiscountPresetsSettings`, `UpiQrSettings`, `ReceiptDesigner`, `FastKeysSettings`, `OperatingHoursSettings`, `KotSettings`, `LoyaltySettings`, `NotificationSettings`, `PrinterModeSelector`, plus the bodies of `KitchenSettings` / `PaymentSettingsPage` / `UpsellSettingsPage` (extract their content out of the page wrapper so it can mount in a pane; keep the route file as a redirect).
**Remove (after migration):** the monolithic body of `SettingsPage.jsx` (becomes a thin wrapper that renders `SettingsLayout`), and the standalone page chrome of the 3 absorbed pages (their settings content is reused).

## Visual / UX
- Two-pane: rail `w-56`-ish, content pane fills the rest (wide — fixes the cramped `max-w-2xl`). Orange/slate Tailwind, **no emoji** (inline SVG icons per category). `focus-visible` rings, `cursor-pointer`, `tabular-nums` for numbers. Active rail item highlighted (color + weight). Search box at the rail top.
- Inline pane toast: small, top-right of the content pane, auto-dismiss ~3s, `aria-live="polite"`.

## Error handling / edge cases
- Unknown or gated-off `:category` → redirect to the first visible category.
- A category whose every section is gated off → not rendered in the rail.
- Search with no match → "No settings match" empty state.
- Each reused component keeps its own error handling; the shell never swallows a section's save errors (surfaced via `notify`).

## Testing
- **Registry/gating:** `settingsCategories` visibility — given a restaurant (segment/plan/flags), the right categories+sections show/hide (qsr-only QSR, delivery-gated Delivery, fastPos-gated Fast POS, push-gated browser-push).
- **Layout/routing:** `/settings/billing` renders the Billing category active; unknown category redirects; old routes (`/kitchen-settings` etc.) redirect to the right category.
- **Rail:** active highlight; search filters categories + section labels and navigating to a result selects the category.
- **Content:** the active category renders its sections; a section's `notify` renders the pane toast (not a page-top banner).
- **Reused components:** unchanged — their existing tests stay green; add a smoke test that each reused component still mounts inside a pane.
- **No-regression:** every setting reachable (a test that walks the registry and asserts each of the migration-table rows resolves to a rendered section). `npm run build` clean.

## Build slices
1. **Registry + shell** — `settingsCategories` (data only, with gates) + `SettingsLayout`/`SettingsRail`/`SettingsContent` rendering existing components; `/settings` + `/settings/:category` routing. (General/Ordering/Fast POS/Billing/Notifications/Account using already-extractable components.)
2. **Extract inline sections** — pull the bits currently inline in `SettingsPage.jsx` (business type, QSR/counter, Fast-POS toggles, table-sessions+PWA-approval, delivery, browser-push, active-sessions, zone-pricing, current-plan) into small section components wired into the registry.
3. **Absorb sibling pages** — extract Kitchen / Payment / Upsell page bodies into section components; mount under Kitchen/Billing/Ordering; convert the old routes to redirects; collapse the sidebar nav links.
4. **Search + inline toast + mobile** — rail search/filter, pane-anchored toast, and the list→detail mobile collapse.
5. **Verify** — registry walk (every migration-table row renders), gating tests, redirects, no-regression, build.

## Constraints
- Client-only, no server change. Reuse existing setting components verbatim (no logic rewrite). Orange/slate Tailwind, NO emoji (inline SVG). node 22 x64 for tests; `npm run build` clean each slice. Preserve every existing setting (migration table is the contract). Don't break existing deep links (old routes redirect).
