# Owner Onboarding — "The Launchpad" Redesign

**Date:** 2026-03-29
**Status:** Approved
**Scope:** `client/` (dashboard) + `server/` (auth, menu templates, onboarding state)

## Problem

The current onboarding is a rigid 4-5 step wizard (restaurant details → tables → printer → QR download) that dumps owners on the dashboard with no guidance. Menu creation isn't part of onboarding at all — it happens post-setup in MenuManager. There's no data import during onboarding (CSV import is gated behind Growth+ plan). There's no persistent progress tracker or "what's next" guide. The flow is identical for a chai stall uncle and a multi-outlet chain owner.

## Design Philosophy

**"The Launchpad"** — three connected phases that adapt to the owner's skill level, with the singular goal of getting a real menu live before the owner closes the tab.

Principles:
- **Menu first** — a restaurant with a menu feels real. A restaurant with just a name feels like a form.
- **Adaptive paths** — file upload for POS migrators, quick-add for typists, templates for fresh starters.
- **One screen per decision** — no overwhelming multi-field forms.
- **The guide IS the checklist** — no separate tutorial. The Launchpad persists as both setup tracker and growth guide.
- **Works for everyone** — simple enough for a first-time smartphone user, fast enough for a tech-savvy chain owner.

## Phase 1: Quick Identity

**Goal:** Account created in under 2 minutes.

**Single screen, 4 inputs:**

| Field | Required | Notes |
|-------|----------|-------|
| Restaurant name | Yes | Auto-generates slug |
| Your name | Yes | Owner name |
| Phone | Yes | Primary login identity |
| Password | Yes | Min 6 chars. Email-based auth stays (phone stored for contact, email collected later in Launchpad). OTP auth is a future enhancement, not part of this spec. |
| Segment | Yes | Visual cards: Restro, Cafe, QSR, Cloud Kitchen |

**What's removed from current registration:**
- Email — collected later in Launchpad (address & details step). Phone is used as the contact identifier at registration; email added when owner fills in "address & details."
- City, address, GSTIN — collected in Launchpad before "Go Live"

**After "Create my restaurant":**
- Server creates Restaurant with `onboarding.phase = 'menu'`
- JWT issued
- Immediate redirect to Phase 2

## Phase 2: Menu First

**Entry screen — one question:** "How do you want to add your menu?"

Four paths:

### Path A: "I have a file" — Smart CSV/Excel Import

**Step 1: Upload**
Drag-and-drop zone + file picker. Accepts `.csv`, `.xlsx`, `.xls`.

**Step 2: Smart Column Mapping**
Three-layer auto-detection:

**Layer 1 — Known POS format detection:**

| POS System | Signature columns | Result |
|---|---|---|
| PetPooja | `itemname`, `itemcategory`, `itemprice`, `foodtype` | Full auto-map, skip to preview |
| POSist | `Item Name`, `Menu Group`, `Selling Price`, `Veg/Non Veg` | Full auto-map |
| Torqus | `ProductName`, `Category`, `MRP` | Full auto-map |

If detected: "We recognized this as a PetPooja export!" → skip mapping UI, go to preview.

**Layer 2 — Fuzzy header matching:**

| Field | Match patterns |
|---|---|
| Name | "item name", "dish name", "name", "item", "dish", "product", "menu item" |
| Price | "price", "rate", "mrp", "cost", "amount", "selling price", "sp" |
| Category | "category", "type", "group", "section", "course", "menu group" |
| Veg | "veg", "is_veg", "food type", "veg/non-veg", "diet", "foodtype" |

Case-insensitive, whitespace-normalized, substring matching.

**Layer 3 — Content-based inference (fallback for no/garbage headers):**
- Column with mostly text (2-50 chars) → likely Name
- Column with mostly numbers → likely Price
- Column with few unique values (< 15) → likely Category
- Column with "veg"/"non-veg"/"yes"/"no" → likely Veg

**Mapping UI:** Each detected mapping shown as a dropdown. Owner can override. Only Name and Price required. Category defaults to "Uncategorized" if unmapped.

**Value normalization:**

| Field | Rules |
|---|---|
| Price | Strip `₹`, `,`, spaces. Parse float. Flag NaN. |
| Veg | "veg"/"v"/"yes"/"1"/"true"/"vegetarian" → true. "non-veg"/"nv"/"no"/"0" → false. |
| Category | Title case. Trim. Common aliases: "starters" → "Starters", "main" → "Main Course". |
| Name | Trim. Flag duplicates as warning. |

**Step 3: Preview & Fix**
- Valid items listed with green indicator
- Problem items (missing price, invalid data) highlighted amber with inline edit
- "Import N valid items" button — can skip broken rows
- Duplicate names get a warning badge but are allowed

**Limits:** 500 items max per import.

**Server integration:** Client transforms mapped data into the CSV format that `/menu/import-csv` already accepts. No server-side parsing changes.

### Path B: "I'll type it in" — Quick Add

Minimal rapid-fire form:
- Name, Price, Category (dropdown with auto-populated + common defaults), Veg/Non-veg toggle
- After adding: form clears, item appears in "recently added" list below
- No description, images, variants, modifiers — enhancements come later
- "Done" navigates to Launchpad

### Path C: "Start with a template" — Pre-built Menus

Template picker filtered by segment. After selection:
- All items listed by category with editable price fields
- Toggle items off (strikethrough) to remove
- "+" button at bottom of each category for custom additions
- "Use this menu" imports kept items

**Templates (7 curated for Indian market):**

| Template | Segments | ~Items | Categories |
|---|---|---|---|
| North Indian Restaurant | restro, restro_hotel | 45 | Starters, Soups, Main Course, Biryani, Breads, Sides, Desserts, Beverages |
| South Indian | restro | 38 | Dosa, Idli & Vada, Uttapam, Rice, Curries, Beverages |
| Cafe & Bakery | cafe | 32 | Hot Coffee, Cold Coffee, Tea, Shakes, Sandwiches, Pastries, Snacks |
| QSR / Fast Food | qsr | 28 | Burgers, Wraps, Fries & Sides, Combos, Beverages |
| Bar & Restaurant | bar_restro, bar_restro_hotel | 52 | Starters, Mains, Breads, Biryani, Chinese, Desserts, Mocktails, Beverages |
| Chinese / Indo-Chinese | restro | 30 | Soups, Starters, Noodles, Fried Rice, Main Course, Beverages |
| Street Food / Chaat | qsr | 22 | Chaat, Momos, Rolls, Snacks, Beverages |

Templates stored as JSON in `server/src/data/menu-templates/`. Served via authenticated API endpoint.

### Path D: "Skip for now"

Goes straight to Launchpad. Menu shows as incomplete in checklist.

### CSV Import During Onboarding — Plan Gate

CSV import is ungated during onboarding. Server skips `csvImport` feature check when `onboarding.phase !== 'live'`. After Go Live, normal plan gating applies in MenuManager.

## Phase 3: The Launchpad

Lives at `/launchpad`. Default landing page until Go Live.

### Launch Checklist

**Essential steps (required for Go Live):**
1. ✅ Create restaurant *(done in Phase 1)*
2. ✅ Add menu *(done in Phase 2, or must be done here if skipped)*
3. ⬜ Set up tables / counter

**Recommended steps (not blocking Go Live):**
4. ⬜ Download QR codes
5. ⬜ Add address & details (city, address, GSTIN, email)
6. ⬜ Configure printer
7. ⬜ Place a test order

**Key behaviors:**
- **Inline expansion:** Tapping an incomplete step expands a mini-form in place — no page navigation. Tables? Count + "Create" button. Printer? Type selector + IP. Address? Three fields.
- **Any order:** Steps are suggested, not enforced. Owner completes in any sequence.
- **Go Live button:** Disabled until 3 essentials done. Tapping marks `onboarding.phase = 'live'`, sets `goLiveAt`, and redirects to dashboard.
- **Auto-completion:** Phase 1 and 2 steps pre-checked. Owner sees progress immediately.

### After Go Live — Grow Missions

Launchpad transforms. Launch checklist collapses. New missions appear in progressive weekly groupings:

**Week 1: Basics**
- Add staff accounts
- Customize menu (images, descriptions, variants)
- Set up KDS (Kitchen Display)

**Week 2: Operations** *(appears after 3+ days or Week 1 mostly done)*
- Enable delivery (🔒 Growth plan)
- Analytics dashboard (🔒 Growth plan)
- Configure ordering flow (guided tree)

**Week 3+: Growth**
- AI features (🔒 Growth plan)
- Review management (🔒 Growth plan)
- Invite customers to rate

**Key behaviors:**
- Plan-gated missions show 🔒 with upgrade prompt on tap
- Each mission expands with 1-2 sentence explanation + direct action button
- Dashboard becomes default landing after Go Live; Launchpad accessible from sidebar as "Setup Guide"
- Launchpad never disappears — it evolves from setup into growth guide

## Data Model

New `onboarding` subdocument on Restaurant schema:

```javascript
onboarding: {
  phase: {
    type: String,
    enum: ['identity', 'menu', 'launchpad', 'live'],
    default: 'identity',
  },
  completedSteps: [{
    type: String,
    enum: ['restaurant', 'menu', 'tables', 'qr', 'address', 'printer', 'testOrder'],
  }],
  goLiveAt: Date,
  growMissionsUnlocked: [String],  // ['week1', 'week2', 'week3']
  growMissionsCompleted: [String], // ['staff', 'kds', 'menuCustomize', ...]
}
```

## Routing

```
/register          → QuickIdentity (Phase 1)
/onboarding/menu   → MenuFirst (Phase 2)
/launchpad         → Launchpad (Phase 3)
/dashboard         → Dashboard (post Go Live default)
```

**Redirect logic:**
- Not authenticated → `/login`
- `onboarding.phase === 'identity'` → `/register`
- `onboarding.phase === 'menu'` → `/onboarding/menu`
- `onboarding.phase === 'launchpad'` → `/launchpad`
- `onboarding.phase === 'live'` → `/dashboard`

## Codebase Plan

### Reuse as-is
- `server/src/controllers/menu.controller.js` — `importCsv` endpoint (smart mapping is client-side)
- `server/src/controllers/table.controller.js` — `bulkCreate`, CSV import, QR generation
- `server/src/controllers/restaurant.controller.js` — `patchMe` for address/details
- `client/src/config/plans.js` — plan features and segment overrides
- `client/src/pages/owner/MenuManager.jsx` — linked from Launchpad
- `client/src/pages/owner/TablesPage.jsx` — linked from Launchpad

### Reuse with modifications
- `server/src/controllers/auth.controller.js` — `register()` simplified: fewer required fields, set `onboarding.phase`
- `server/src/models/Restaurant.js` — add `onboarding` subdocument
- `server/src/controllers/menu.controller.js` — skip `csvImport` plan check when `onboarding.phase !== 'live'`
- `client/src/App.jsx` — add onboarding routes, redirect logic based on `onboarding.phase`

### Build new — Server

| File | Purpose |
|---|---|
| `server/src/data/menu-templates/*.json` | 7 curated menu template JSON files |
| `server/src/controllers/menuTemplate.controller.js` | List templates (filtered by segment), get by ID |
| `server/src/routes/menuTemplate.routes.js` | `GET /restaurants/menu-templates`, `GET /restaurants/menu-templates/:id` |

### Build new — Client

| File | Purpose |
|---|---|
| `pages/owner/onboarding/QuickIdentity.jsx` | Phase 1: 4-field registration with segment cards |
| `pages/owner/onboarding/MenuFirst.jsx` | Phase 2: path picker (file / type / template / skip) |
| `pages/owner/onboarding/MenuImportFile.jsx` | Smart CSV/Excel upload + column mapping + preview |
| `pages/owner/onboarding/MenuQuickAdd.jsx` | Rapid-fire item entry form |
| `pages/owner/onboarding/MenuTemplate.jsx` | Template picker + price editing + item toggling |
| `pages/owner/onboarding/columnMapper.js` | Auto-detection: POS formats, fuzzy matching, content inference |
| `pages/owner/Launchpad.jsx` | Phase 3: launch checklist + grow missions |
| `components/owner/LaunchpadStep.jsx` | Expandable checklist item with inline form |
| `components/owner/ProgressBar.jsx` | Horizontal completion indicator |

### Remove (after new flow is stable)
- `pages/owner/OnboardingWizard.jsx` — replaced entirely by the 3-phase flow
