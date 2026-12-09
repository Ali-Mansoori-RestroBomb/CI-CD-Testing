# Menu Manager UX Refactor — Plan (A → B → C)

**Created:** 2026-04-21
**Scope:** `client/src/pages/owner/MenuManager.jsx` + supporting bits
**Driver:** Current page mixes 6 header actions, a persistent import card, a 7-col dense table, and a full-page inline form. At 330 items (Highway Kitchen reality) this is slow to scan and heavy to edit. We'll ship in three ordered phases so each is independently valuable and each can be reviewed / rolled back.

---

## Phase A — Restructure the frame (cosmetic, ship first)

**Goal:** Cut visual noise. Same data model, same table, same form — just better shell.

**Effort:** ~2–3 hours
**Risk:** Very low. Pure client-side. Zero API change.

### Tasks

1. **Collapse header actions into a "More" menu**
   - Keep `Add item` as the only primary button.
   - Move `Download template`, `Import CSV`, `Apply variants to category` into a dropdown labelled `More ▾`.
   - **Remove** `Sync Swiggy` / `Sync Zomato` buttons — they already live in `/aggregator` Hub. Leaving them here double-surfaces the feature.
   - File: `MenuManager.jsx` (PageHeader actions block, lines ~613–632).

2. **Hide the persistent Import/Zomato hero card when items exist**
   - Currently shown always. Change condition: only render when `items.length === 0` (post-loading). Empty-state grows to include the import guide links.
   - Delete `showImportCardExpanded` state and the expand/collapse logic — not needed once hidden at >0 items.
   - File: `MenuManager.jsx` (lines ~649–699).

3. **Widen the page**
   - `mx-auto max-w-4xl` → `mx-auto max-w-7xl`.
   - Table already has `overflow-x-auto`, so extra width just removes useless margins on big screens.
   - File: `MenuManager.jsx` (line 607).

4. **Add "Preview menu" link**
   - Owner clicks → new tab to customer PWA home for their restaurant (no table required — PWA has a public restaurant-landing route).
   - URL format: `${PWA_BASE_URL}/r/${restaurantId}` (or the first table's scan URL if that's the only public entry).
   - Surface next to `Add item` in the header.
   - File: `MenuManager.jsx`. May need to read `VITE_PWA_BASE_URL` from env — check `customer-pwa/vite.config.js` for canonical route.

5. **Dedupe `Download template` button**
   - Appears in header, in hero card, and in the CSV import card. Header version goes into the `More` menu; hero-card version goes away with (2); import-card version stays inside the import flow. Net: 3 → 1.

6. **Sticky form footer (lightweight)**
   - Wrap the bottom `Save / Cancel` row in a `sticky bottom-0 bg-white border-t py-3` wrapper so on long forms (330-item menus = owners with lots of modifier groups) the save button is always reachable without scrolling to the bottom.
   - File: `MenuManager.jsx` lines ~1547–1550.

7. **Remove `window.confirm` for delete → inline two-step confirm**
   - `Delete` button → changes to `Confirm delete?` in danger color for 3 seconds, then clicking again calls the API. Avoids browser native modal mismatch.
   - File: `MenuManager.jsx` line 445 (`handleDelete`) + actions cell ~1688.

### Validation
- Visual walkthrough on Highway Kitchen (330 items).
- Existing tests: none specific to this page. Run `npm run build` in `client/` to catch any JSX errors.
- Manual: confirm add/edit/delete still work, filters still work, socket update still works.

### Shippable unit
One PR titled `menu: declutter header + widen page + sticky form footer`.

---

## Phase B — List redesign + drawer form (real refactor)

**Goal:** Replace the 7-col flat table with a scannable, category-grouped view. Move the form out of the main flow into a side drawer. Keep the table as an optional "Spreadsheet view" for power users.

**Effort:** ~1 day
**Risk:** Medium. Changes muscle memory. Introduces a new layout primitive.

### Tasks

1. **Build a reusable `Drawer.jsx` primitive**
   - Right-side slide-in panel, `w-[min(640px,95vw)]`, semi-transparent backdrop, `Esc` to close, focus trap.
   - File: `client/src/components/ui/Drawer.jsx` (new).
   - Export from `components/ui/` index if one exists.

2. **Move the add/edit form into the drawer**
   - `showForm` now opens a `<Drawer>`; list stays visible behind. Scroll position preserved.
   - Drawer has sticky header (title + close X) and sticky footer (Save / Cancel). Phase A's sticky footer work rolls into this.
   - File: `MenuManager.jsx` — the entire form JSX block (~lines 835–1553) extracts into `MenuItemForm.jsx` component, drawer contains it.

3. **Extract the form into its own component**
   - `client/src/components/menu/MenuItemForm.jsx` (new)
   - Takes props: `{ restaurantId, restaurant, categories, items, preparations, initialForm, editingId, onSave, onCancel }`.
   - Contains form state, handlers, and all 4 sections. MenuManager shrinks from 1701 lines to ~700.

4. **Replace the flat table with category-grouped cards (primary view)**
   - Default view: "Card view". Table becomes "Spreadsheet view" via a view toggle top-right.
   - Groups: one collapsible section per category. Collapsed state persisted in `localStorage.menuManagerCollapsed`.
   - Each item card (replaces row):
     - Left: 80×80 image (2× bigger than today), fallback gradient with initials
     - Center: `{name}` (bold) / `{description}` (truncated, 2 lines) / `{price or variants}` / tag pills (compact)
     - Right: inline controls — availability toggle switch (pill), `Edit`, `Duplicate`, `Delete` (icon-only on desktop, labelled on mobile)
   - File: `MenuManager.jsx` + `client/src/components/menu/MenuItemCard.jsx` (new) + `client/src/components/menu/CategoryGroup.jsx` (new).

5. **Inline-edit price and availability**
   - Availability toggle on the card calls the existing `/availability` endpoint (already built).
   - Price inline edit: click the price → becomes a small input, blur or Enter commits a PATCH. Variants still require drawer.
   - File: `MenuItemCard.jsx`.

6. **Keep spreadsheet view toggle**
   - Small `List · Cards` segmented control in the filters row. Persist in `localStorage.menuManagerViewMode`.
   - File: `MenuManager.jsx`.

7. **Filters → chip row**
   - Replace 3 `<select>` with chip-style filter buttons: `All · Available · Unavailable · Veg · Non-veg · Missing image · No description`.
   - Category filter stays as a select (328 items → 26 categories, chip row doesn't scale).
   - File: `MenuManager.jsx` filters section (~1565–1602).

### Non-goals for Phase B
- Drag to reorder — defer to a follow-up. `sortOrder` field stays for now, managed via the form.
- Category manager (rename/merge) — separate future plan.

### Validation
- Same set: add / edit / delete / filter / search / socket update.
- New: card view renders 330 items without jank (virtualize only if profiling shows it needs it — likely fine at 330).
- New: Drawer traps focus and closes on Esc.
- View toggle persists across reloads.

### Shippable unit
One PR titled `menu: category-grouped cards + drawer form (spreadsheet fallback kept)`.

---

## Phase C — Bulk mode

**Goal:** Multi-select items and apply one operation to all. Unblocks menu-wide cleanup: mark half the menu unavailable for a slow day, migrate items between categories, bulk prep-time tune.

**Effort:** ~1 day (½ client, ½ server)
**Risk:** Medium-high — bulk destructive ops need care (bulk delete, bulk category change).

### Tasks

**Server**

1. **Add bulk endpoint** `POST /restaurants/:rid/menu/items/bulk`
   - Body: `{ ids: [...], action: 'setAvailability'|'setCategory'|'setPrepTime'|'delete', payload: { ... } }`
   - `setAvailability`: `{ available: boolean }` — loops existing availability path so StockMutator hooks still run
   - `setCategory`: `{ category: string }` — updateMany
   - `setPrepTime`: `{ prepTime: number }` — updateMany
   - `delete`: hard delete with confirmation — updateMany with soft-delete if we add `deletedAt` later; for now `deleteMany`
   - Returns `{ matched, modified, skipped: [{id, reason}] }`
   - File: `server/src/controllers/menu.controller.js` (add `bulkUpdateItems`) + `server/src/routes/menu.routes.js` (new route).
   - Guard: `requireOwnerOrManager` + `requireActivePlan`. Cap at 500 ids per request.

2. **Audit log entries** — one entry per bulk op (not per item) with ids list capped at 100 for storage. Use existing audit infra if present; otherwise console + log later.

**Client**

3. **Add selection state**
   - `selectedIds: Set<string>` in MenuManager.
   - Checkbox on each card (phase B) and each row (spreadsheet view).
   - Header checkbox = "select all in this category" / "select all visible".

4. **Floating bulk action bar**
   - Appears at the bottom when `selectedIds.size > 0`.
   - Layout: `"{n} selected"  [Mark available] [Mark unavailable] [Change category ▾] [Prep time...] [Delete...] [Clear]`
   - Destructive actions (delete, change category) open a confirmation dialog.
   - File: `client/src/components/menu/BulkActionBar.jsx` (new).

5. **Confirmation dialog for destructive bulk ops**
   - Inline or modal? Modal is cleaner — build a small `Modal.jsx` primitive if not already present (Phase B's Drawer might cover it, but Modal is centered/smaller and is the right fit for confirms).
   - Message: "Delete {N} items? This cannot be undone." Input: type `DELETE` to enable the button for N > 10 to prevent fat-finger disasters.

6. **Bulk result toast**
   - "Updated 28 items · 2 skipped" with `View` link that highlights the skipped rows.

### Validation
- Unit: the `bulk` controller for each action path.
- Manual: select 50 items, mark unavailable, confirm socket `menu:availability_changed` fires once per item (or better: batched). If cascade is too loud, add debounced emit.
- E2E (nice to have): Playwright test in `e2e/` that selects 3 items and bulk-toggles availability.

### Shippable unit
Two PRs, server first:
- `menu: bulk update endpoint`
- `menu: bulk selection + action bar`

---

## Sequencing and dependencies

| Phase | Depends on | Parallel-safe with | Can ship without later phase? |
|-------|-----------|---------------------|-------------------------------|
| A | — | — | ✅ |
| B | A's sticky footer work (merged-in) | — | ✅ (C assumes B's card view for checkboxes but could work on spreadsheet view) |
| C | B (for the card view checkboxes) | — | ✅ |

**Branch strategy:** three topic branches off `main`. Merge A first. Rebase B onto A. Rebase C onto B.

## Out of scope (future work)

- Drag-to-reorder items within a category
- Category manager (rename / merge / reorder categories)
- Inline menu analytics (orders / revenue per item) — already lives in `/menu/intelligence`, just link to it
- AI "Suggest descriptions" for items missing one — natural fit but separate plan
- Undo for destructive bulk ops (requires soft-delete migration)

## Open questions

1. **View toggle default**: Card view for all users, or keep returning spreadsheet view for users who've had the page open already? → Default to Card, respect `localStorage.menuManagerViewMode` when set.
2. **Empty state at 0 items**: Should it still show the full import-flow guide (current hero card contents)? → Yes, rich empty state is the right place for onboarding content.
3. **Preview menu URL**: Does the customer PWA have a restaurant-landing route that doesn't require a table token? If not, we pick the first table. → Check `customer-pwa/src/App.jsx` before Phase A task 4.
