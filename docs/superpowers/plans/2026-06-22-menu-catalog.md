# Menu / Catalog Improvements Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clarify the menu-item variants/add-ons editor (D1), add a "Vegetable" ingredient category (D2), and give the owner a one-tap "today's special" toggle on the menu list (D4).

**Architecture:** D2 is a two-place enum addition. D1 extracts the add-ons editing into a focused, unit-tested `AddonsEditor.jsx` component (name + Required + Single/Multiple + custom options → emits the existing `modifierGroups` shape), then wires it into the large `MenuManager.jsx` and demotes "Price variants" to a small optional "Price by size" box (dropping the raw `key` field). D4 adds a per-item quick toggle on the menu-management list that PATCHes `isTodaysSpecial`. No schema change; the PWA already renders all of this.

**Tech Stack:** React + Vite + Tailwind (client); Node ESM + Mongoose (server); tests = Vitest (client, node 22 x64) + `node --test` + mongodb-memory-server (server).

## Global Constraints

- **NO emoji** — inline SVG / existing client icon conventions only.
- **No schema change for D1** — map onto existing `MenuItem.modifierGroups[]` (`{ id, name, required, min, max, options:[{ id, label, priceAdjust }] }`) and `priceVariants[]` (`{ key, label, price }` + `variantType`).
- **Add-ons mapping:** **Single** ⇒ `max:1`; **Multiple** ⇒ `max:` = `Math.max(2, options.length)`; **Required** ⇒ `min:1`, else `min:0`.
- **Price by size:** the `key` is **auto-derived from the label** (slug) — the owner never edits a raw `key`.
- **D2 enum value is exactly** `'Vegetable'`, added to BOTH the client const and the server enum (kept in sync).
- Server DB tests MUST be prefixed `MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod`.
- Client tests run under node 22 x64 (`npx vitest run`); each client task ends with `npm run build` passing.
- Do NOT commit `sdd/` scratch files.

---

## File Structure

- `server/src/models/Ingredient.js` — add `'Vegetable'` to the `category` enum (Task 1).
- `client/src/pages/owner/InventoryPage.jsx` — add `'Vegetable'` to `INGREDIENT_CATEGORIES` (Task 1).
- `client/src/components/owner/AddonsEditor.jsx` — NEW focused add-ons editor (Task 2).
- `client/src/pages/owner/MenuManager.jsx` — wire AddonsEditor, demote price-variants to "Price by size", drop raw key field (Task 3); add the today's-special list toggle (Task 4).

---

### Task 1: D2 — add "Vegetable" ingredient category

**Files:**
- Modify: `server/src/models/Ingredient.js` (the `category` enum, ~line 19)
- Modify: `client/src/pages/owner/InventoryPage.jsx` (the `INGREDIENT_CATEGORIES` const, ~line 30)
- Test: `server/src/models/ingredient.category.test.js`

**Interfaces:**
- Produces: `Ingredient.category` accepts `'Vegetable'`; the client category dropdown lists it.

- [ ] **Step 1: Write the failing test**

```javascript
// server/src/models/ingredient.category.test.js
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import Ingredient from './Ingredient.js';

let mongo;
before(async () => { mongo = await MongoMemoryServer.create(); await mongoose.connect(mongo.getUri()); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });
beforeEach(async () => { await Ingredient.deleteMany({}); });

test('Vegetable is an accepted ingredient category', async () => {
  const rid = new mongoose.Types.ObjectId();
  const ing = await Ingredient.create({ restaurantId: rid, name: 'Tomato', unit: 'kg', category: 'Vegetable' });
  assert.equal(ing.category, 'Vegetable');
});

test('an off-list category is rejected', async () => {
  const rid = new mongoose.Types.ObjectId();
  await assert.rejects(() => Ingredient.create({ restaurantId: rid, name: 'X', unit: 'kg', category: 'NotARealCategory' }));
});
```

(Read `server/src/models/Ingredient.js` first to use the REAL required fields in `create()` — `name`/`unit`/`restaurantId` plus any others; match them so creation only fails on the category, not a missing field.)

- [ ] **Step 2: Run** `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/models/ingredient.category.test.js` — Expected: the first test FAILS (Vegetable not in enum).

- [ ] **Step 3: Implement** — add `'Vegetable'` to the `category` enum in `Ingredient.js` (place after `'Produce'`); add `'Vegetable'` to `INGREDIENT_CATEGORIES` in `InventoryPage.jsx` in the same position. `node --check` is not needed (Mongoose) but confirm the client file parses by `npm run build` in a later task — for this task just the two edits + the server test.

- [ ] **Step 4: Run the test — Expected: 2 pass.**

- [ ] **Step 5: Commit** — `feat(inventory): add Vegetable ingredient category`

---

### Task 2: D1 — `AddonsEditor.jsx` component

**Files:**
- Create: `client/src/components/owner/AddonsEditor.jsx`
- Test: `client/src/components/owner/__tests__/AddonsEditor.test.jsx`

**Interfaces:**
- Produces: `<AddonsEditor value={groups} onChange={fn} />` where `groups` is the `MenuItem.modifierGroups` array (`[{ id, name, required, min, max, options:[{ id, label, priceAdjust }] }]`). The component edits group name, a **Required** toggle, a **Single/Multiple** switch, and per-option `{ label, priceAdjust }` rows; on every change it calls `onChange(nextGroups)` with the canonical shape: **Single ⇒ `max:1`**, **Multiple ⇒ `max: Math.max(2, options.length)`**, **Required ⇒ `min:1` else `min:0`**. `id` fields are generated (e.g. `crypto.randomUUID?.() ?? String(index)`); the owner never sees raw ids.

- [ ] **Step 1: Write the failing test**

```jsx
// client/src/components/owner/__tests__/AddonsEditor.test.jsx
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AddonsEditor from '../AddonsEditor.jsx';

function lastCall(fn) { return fn.mock.calls[fn.mock.calls.length - 1][0]; }

describe('AddonsEditor', () => {
  it('emits a required single-choice group (max 1, min 1) with custom options', () => {
    const onChange = vi.fn();
    render(<AddonsEditor value={[]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /add a group/i }));
    fireEvent.change(screen.getByLabelText(/group name/i), { target: { value: 'Roti type' } });
    fireEvent.click(screen.getByLabelText(/required/i));               // turn Required on
    fireEvent.click(screen.getByRole('button', { name: /^single$/i })); // ensure Single
    fireEvent.click(screen.getByRole('button', { name: /add option/i }));
    fireEvent.change(screen.getByLabelText(/option label/i), { target: { value: 'Wheat roti' } });
    fireEvent.change(screen.getByLabelText(/option price/i), { target: { value: '0' } });
    const groups = lastCall(onChange);
    expect(groups[0].name).toBe('Roti type');
    expect(groups[0].required).toBe(true);
    expect(groups[0].min).toBe(1);
    expect(groups[0].max).toBe(1);
    expect(groups[0].options[0]).toMatchObject({ label: 'Wheat roti', priceAdjust: 0 });
  });

  it('Multiple sets max > 1', () => {
    const onChange = vi.fn();
    render(<AddonsEditor value={[{ id: 'g1', name: 'Extras', required: false, min: 0, max: 1, options: [{ id: 'o1', label: 'Cheese', priceAdjust: 30 }, { id: 'o2', label: 'Olives', priceAdjust: 20 }] }]} onChange={onChange} />);
    fireEvent.click(screen.getByRole('button', { name: /^multiple$/i }));
    const groups = lastCall(onChange);
    expect(groups[0].max).toBeGreaterThan(1);
    expect(groups[0].required).toBe(false);
    expect(groups[0].min).toBe(0);
  });
});
```

(If the exact `aria-label`/role text differs, set your component's labels to match these queries — the test defines the contract: a "group name" labelled input, a "Required" labelled checkbox, "Single"/"Multiple" buttons, "Add option"/"Add a group" buttons, "option label"/"option price" labelled inputs.)

- [ ] **Step 2: Run** `cd client && npx vitest run src/components/owner/__tests__/AddonsEditor.test.jsx` — Expected: FAIL (component not found).

- [ ] **Step 3: Implement `AddonsEditor.jsx`** — a controlled component. Render each group: a `aria-label="group name"` text input; a `aria-label="Required"` checkbox; two buttons `Single`/`Multiple` (active state styled); per-option rows with `aria-label="option label"` + `aria-label="option price"` (a `+₹` number) + a remove `×`; an "Add option" button; an "Add a group" button at the bottom. On any edit, compute and emit the full groups array applying the mapping (Single→max1, Multiple→`Math.max(2, options.length)`, Required→min1 else min0), generating `id`s for new groups/options. Inline SVG icons only; explicit text colours. Help text per the spec.

- [ ] **Step 4: Run — Expected: 2 pass.** Then `cd client && npm run build`.

- [ ] **Step 5: Commit** — `feat(menu): AddonsEditor component (named choices, required, single/multiple)`

---

### Task 3: D1 — wire AddonsEditor into MenuManager + "Price by size" box

**Files:**
- Modify: `client/src/pages/owner/MenuManager.jsx` (the modifier-groups section ~1148–1370 and the price-variants section ~900–980)
- Test: `client/src/pages/owner/__tests__/menuManagerAddons.test.jsx`

**Interfaces:**
- Consumes: `AddonsEditor` (Task 2). Produces: MenuManager's customization section renders `<AddonsEditor>` bound to the form's `modifierGroups`; the pricing section's variants UI is a small optional **"Price by size"** box that edits `priceVariants` with an **auto-derived `key`** (label→slug) and sets `variantType` (`'portion'`).

- [ ] **Step 1: Read MenuManager.jsx** — find the form-state object and how `modifierGroups` + `priceVariants` are read/written (the `form`/`setForm` shape). Note the exact field names so AddonsEditor's `value`/`onChange` bind to `form.modifierGroups`.

- [ ] **Step 2: Write the failing test** — render `MenuManager` (or the item-edit form it renders) in edit mode for an item; assert the heading **"Add-ons & choices"** is present (the renamed section) and the old standalone raw `key` input for variants is gone; assert editing a price-by-size row with label "Full" produces a `priceVariants` entry whose `key` is the derived slug `full` (not a typed key). Mock axios + any context per existing MenuManager tests (read an existing one for the mount pattern; if MenuManager is hard to mount whole, test the extracted variants sub-render or the slug helper directly — but prefer mounting the form).

- [ ] **Step 3: Run** — Expected: FAIL.

- [ ] **Step 4: Implement** — replace the old "Modifier groups" JSX block with `<AddonsEditor value={form.modifierGroups || []} onChange={(g) => setForm((p) => ({ ...p, modifierGroups: g }))} />` under a heading **"Add-ons & choices"** + the spec's help text. Convert the price-variants editor into the compact **"Price by size"** box: keep label + price inputs, REMOVE the raw `key` text input, and derive `key` from the label via a slug helper (`label.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')`); set `variantType: 'portion'` when variants exist. Keep the existing template quick-fill buttons if present (optional). Preserve save/submit behavior (the form still posts `priceVariants`/`modifierGroups` as before).

- [ ] **Step 5: Run the test + `npm run build`** — Expected: pass + clean build. Also re-run any existing MenuManager test (no-regression).

- [ ] **Step 6: Commit** — `feat(menu): clearer Add-ons & choices + Price by size editor`

---

### Task 4: D4 — today's-special quick toggle on the menu list

**Files:**
- Modify: `client/src/pages/owner/MenuManager.jsx` (the menu-item list row/card)
- Test: `client/src/pages/owner/__tests__/menuTodaysSpecialToggle.test.jsx`

**Interfaces:**
- Produces: each menu-item row has a "Today's special" toggle; clicking it PATCHes the item's `isTodaysSpecial` via the existing menu-item update API and reflects the new state.

- [ ] **Step 1: Read MenuManager.jsx** — find the menu-item LIST rendering + the existing API helper used to update a menu item (the axios call / `client/src/api` helper for `PUT`/`PATCH /restaurants/:rid/menu/items/:id`). Use that exact helper/endpoint.

- [ ] **Step 2: Write the failing test** — render the menu list with one item `{ _id:'m1', name:'Latte', isTodaysSpecial:false }` (mock the data source + axios). Find the row's "Today's special" toggle (give it `aria-label="Toggle today's special"`), click it, and assert the update API was called with the item id and `isTodaysSpecial: true`.

```jsx
// key assertion
expect(axios.patch /* or put */).toHaveBeenCalledWith(
  expect.stringContaining('/menu/items/m1'),
  expect.objectContaining({ isTodaysSpecial: true })
);
```

(Match the REAL verb/URL the existing menu-update helper uses — read it first.)

- [ ] **Step 3: Run** — Expected: FAIL.

- [ ] **Step 4: Implement** — add a compact toggle/star control (inline SVG, `aria-label="Toggle today's special"`) to each menu-item list row; on click call the existing update helper with `{ isTodaysSpecial: !current }`, optimistically update the row, and refetch/reconcile on success (mirror how other inline menu-list actions update state). No emoji.

- [ ] **Step 5: Run the test + `npm run build`** — Expected: pass + clean build.

- [ ] **Step 6: Commit** — `feat(menu): one-tap today's special toggle on the menu list`

---

### Task 5: Verification

- [ ] Server: `cd server && MONGOMS_SYSTEM_BINARY=/opt/homebrew/bin/mongod node --test --test-timeout=60000 src/models/ingredient.category.test.js` — pass.
- [ ] Client: `cd client && npx vitest run src/components/owner/__tests__/AddonsEditor.test.jsx src/pages/owner/__tests__/menuManagerAddons.test.jsx src/pages/owner/__tests__/menuTodaysSpecialToggle.test.jsx` — all pass; then `npm run build` — clean.
- [ ] Grep: the InventoryPage category const + Ingredient enum both contain `'Vegetable'`.
- [ ] Manual smoke (optional, dev server): edit an item → add an "Add-ons & choices" group "Roti type" (Required, Single) with Wheat/Maida options → save → reopen shows it; add a "Price by size" without typing a key → saves; toggle "Today's special" on a list row → PWA shows the badge.
- [ ] Commit any fixes: `test(menu): Slice 4 verification`.

---

## Self-Review notes (author)

- **Spec coverage:** D2 (Task 1), D1 add-ons editor (Task 2) + MenuManager wiring/price-by-size/drop-key (Task 3), D4 list toggle (Task 4), verification (Task 5).
- **Decisions resolved:** extract `AddonsEditor.jsx` (yes — keeps the large MenuManager testable); D4 control = an `aria-label="Toggle today's special"` star/toggle on the list row.
- **Risk:** MenuManager.jsx is large; Tasks 3 & 4 must read its real form-state + list-render + API-helper names before editing (each task's Step 1 is a read). The tests define the contracts (renamed heading, derived key, PATCH shape) so behavior is pinned even where exact JSX differs.
