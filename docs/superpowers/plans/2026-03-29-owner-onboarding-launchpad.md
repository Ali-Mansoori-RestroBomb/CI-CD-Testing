# Owner Onboarding "The Launchpad" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the current onboarding wizard with a 3-phase adaptive flow (Quick Identity → Menu First → Launchpad) that gets restaurant owners to a live menu before they close the tab, with smart CSV import and persistent progress tracking.

**Architecture:** Phase 1 (registration) creates a minimal restaurant with `onboarding.phase` tracking. Phase 2 offers 3 menu-add paths (file import with smart column mapping, quick-add, templates). Phase 3 is a persistent Launchpad with inline-expandable checklist steps that evolves into a growth guide post-Go-Live. All menu import paths funnel into the existing `/menu/import-csv` or `/menu/items` server endpoints. New server work: onboarding schema field, menu template API, onboarding-aware CSV import bypass.

**Tech Stack:** React 18, Tailwind CSS, Zustand (auth store), Express/Mongoose (server), SheetJS (xlsx parsing client-side), existing Vite build.

---

## File Structure

### New files — Server

| File | Responsibility |
|------|---------------|
| `server/src/data/menu-templates/north-indian.json` | Template: North Indian Restaurant (~45 items) |
| `server/src/data/menu-templates/south-indian.json` | Template: South Indian (~38 items) |
| `server/src/data/menu-templates/cafe-bakery.json` | Template: Cafe & Bakery (~32 items) |
| `server/src/data/menu-templates/qsr-fast-food.json` | Template: QSR / Fast Food (~28 items) |
| `server/src/data/menu-templates/bar-restaurant.json` | Template: Bar & Restaurant (~52 items) |
| `server/src/data/menu-templates/chinese.json` | Template: Chinese / Indo-Chinese (~30 items) |
| `server/src/data/menu-templates/street-food.json` | Template: Street Food / Chaat (~22 items) |
| `server/src/controllers/menuTemplate.controller.js` | List templates (filtered by segment), get template by ID |
| `server/src/routes/menuTemplate.routes.js` | `GET /me/menu-templates`, `GET /me/menu-templates/:templateId` |

### New files — Client

| File | Responsibility |
|------|---------------|
| `client/src/pages/owner/onboarding/QuickIdentity.jsx` | Phase 1: 5-field registration (name, owner, phone, password, segment) |
| `client/src/pages/owner/onboarding/MenuFirst.jsx` | Phase 2: path picker (file / type / template / skip) |
| `client/src/pages/owner/onboarding/MenuImportFile.jsx` | Upload + smart column mapping + preview + import |
| `client/src/pages/owner/onboarding/MenuQuickAdd.jsx` | Rapid-fire single-item entry |
| `client/src/pages/owner/onboarding/MenuTemplate.jsx` | Template picker + price editing + item toggling |
| `client/src/pages/owner/onboarding/columnMapper.js` | POS detection, fuzzy header matching, content-based inference |
| `client/src/pages/owner/Launchpad.jsx` | Phase 3: launch checklist + grow missions |
| `client/src/components/owner/LaunchpadStep.jsx` | Single expandable checklist item with inline form |

### Modified files

| File | Changes |
|------|---------|
| `server/src/models/Restaurant.js:~180` | Add `onboarding` subdocument to schema |
| `server/src/controllers/auth.controller.js:17-70` | Simplify register: fewer required fields, set `onboarding.phase`, apply segment templates for all segments |
| `server/src/routes/menu.routes.js:18` | Add onboarding bypass for `csvImport` plan gate |
| `server/src/app.js:140-159` | Mount `menuTemplateRoutes` |
| `client/src/App.jsx` | Add onboarding routes, launchpad route, redirect logic |
| `client/src/layouts/OwnerLayout.jsx:15-59` | Add Launchpad to sidebar nav, redirect based on `onboarding.phase` |

---

## Task 1: Add Onboarding Schema to Restaurant Model

**Files:**
- Modify: `server/src/models/Restaurant.js`

- [ ] **Step 1: Add the onboarding subdocument to the Restaurant schema**

In `server/src/models/Restaurant.js`, find the closing of the `settings` subdocument (the line with `frequentItemIds`) and add the `onboarding` field after it, before the `complaintScore` field:

```javascript
  // Add after settings subdocument, before complaintScore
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
    goLiveAt: { type: Date },
    growMissionsUnlocked: [{ type: String }],
    growMissionsCompleted: [{ type: String }],
  },
```

- [ ] **Step 2: Verify the server starts without errors**

Run: `cd server && node --check server.js`
Expected: No syntax errors.

- [ ] **Step 3: Commit**

```bash
git add server/src/models/Restaurant.js
git commit -m "feat(onboarding): add onboarding subdocument to Restaurant schema"
```

---

## Task 2: Simplify Server Registration

**Files:**
- Modify: `server/src/controllers/auth.controller.js:17-70`

- [ ] **Step 1: Update the register function**

Replace the existing `register` function (lines 17-70) with:

```javascript
export async function register(req, res, next) {
  try {
    const { ownerName, phone, password, restaurantName, segment } = req.body;

    // Minimal required fields — email, city, address collected later
    if (!ownerName || !phone || !password || !restaurantName) {
      return res.status(400).json({
        error: 'Missing required fields: ownerName, phone, password, restaurantName',
      });
    }

    // Check for existing phone
    const existing = await Restaurant.findOne({ 'owner.phone': phone });
    if (existing) {
      return res.status(409).json({ error: 'Phone number already registered' });
    }

    const passwordHash = await hashPassword(password);
    const baseSlug = slugify(restaurantName) || 'restaurant';
    const slug = await ensureUniqueSlug(baseSlug);

    // Apply segment template if available
    let plan = { tier: 'starter', isActive: false };
    const validSegments = ['cafe', 'qsr', 'cloud_kitchen', 'restro', 'restro_hotel', 'bar_restro', 'bar_restro_hotel'];
    const segmentVal = validSegments.includes(segment) ? segment : null;

    if (segmentVal) {
      const templateKey = segmentVal === 'cloud_kitchen' ? 'cloud_starter'
        : segmentVal === 'qsr' ? 'qsr_starter'
        : segmentVal === 'cafe' ? 'cafe_starter'
        : null;
      if (templateKey) {
        const template = applySegmentTemplate(templateKey);
        if (template) {
          plan = { tier: template.tier, isActive: false, featureOverrides: template.featureOverrides || {} };
        }
      }
    }

    const restaurant = await Restaurant.create({
      name: restaurantName,
      slug,
      owner: {
        name: ownerName,
        email: `${phone}@placeholder.restrobomb.com`, // placeholder until real email collected
        phone,
        passwordHash,
      },
      segment: segmentVal,
      plan,
      onboarding: {
        phase: 'menu',
        completedSteps: ['restaurant'],
      },
    });

    const token = signToken({
      id: restaurant._id.toString(),
      restaurantId: restaurant._id.toString(),
      email: restaurant.owner.email,
      role: 'owner',
    });

    res.status(201).json({
      token,
      user: {
        id: restaurant._id,
        restaurantId: restaurant._id,
        email: restaurant.owner.email,
        role: 'owner',
      },
      onboardingPhase: 'menu',
    });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 2: Add a login response enhancement to include onboarding phase**

In the same file, find the `login` function's success response and add `onboardingPhase`. Find where it sends the token response and add:

```javascript
    // In the login success response, add:
    onboardingPhase: restaurant.onboarding?.phase || 'live',
```

- [ ] **Step 3: Verify server starts**

Run: `cd server && node --check server.js`
Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/auth.controller.js
git commit -m "feat(onboarding): simplify registration — fewer fields, set onboarding phase"
```

---

## Task 3: Add Onboarding Phase to GET /restaurants/me

**Files:**
- Modify: `server/src/controllers/restaurant.controller.js`

- [ ] **Step 1: Ensure onboarding field is included in getMe response**

The `getMe` endpoint returns the full restaurant document. Mongoose includes all fields by default, so `onboarding` will be included automatically after Task 1. No code change needed unless `getMe` uses a `select()` projection.

Verify by checking the controller:

```bash
cd server && grep -n 'select\|findById\|getMe' src/controllers/restaurant.controller.js | head -10
```

If it uses `.select()`, add `onboarding` to the selection. If it returns the full document, no change needed.

- [ ] **Step 2: Add an endpoint to update onboarding progress**

Add to `server/src/controllers/restaurant.controller.js`:

```javascript
export async function updateOnboarding(req, res, next) {
  try {
    const restaurant = await Restaurant.findById(req.user.restaurantId);
    if (!restaurant) return res.status(404).json({ error: 'Restaurant not found' });

    const { phase, completedStep, growMissionCompleted } = req.body;

    if (phase) {
      const validPhases = ['identity', 'menu', 'launchpad', 'live'];
      if (!validPhases.includes(phase)) {
        return res.status(400).json({ error: 'Invalid phase' });
      }
      restaurant.onboarding.phase = phase;
      if (phase === 'live') {
        restaurant.onboarding.goLiveAt = new Date();
      }
    }

    if (completedStep) {
      const validSteps = ['restaurant', 'menu', 'tables', 'qr', 'address', 'printer', 'testOrder'];
      if (validSteps.includes(completedStep) && !restaurant.onboarding.completedSteps.includes(completedStep)) {
        restaurant.onboarding.completedSteps.push(completedStep);
      }
    }

    if (growMissionCompleted) {
      if (!restaurant.onboarding.growMissionsCompleted.includes(growMissionCompleted)) {
        restaurant.onboarding.growMissionsCompleted.push(growMissionCompleted);
      }
    }

    await restaurant.save();
    res.json({ onboarding: restaurant.onboarding });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 3: Add the route**

In `server/src/routes/restaurant.routes.js`, add after the existing routes:

```javascript
router.patch('/me/onboarding', requireOwner, restaurantController.updateOnboarding);
```

And add `updateOnboarding` to the controller import.

- [ ] **Step 4: Commit**

```bash
git add server/src/controllers/restaurant.controller.js server/src/routes/restaurant.routes.js
git commit -m "feat(onboarding): add PATCH /me/onboarding endpoint for phase and step tracking"
```

---

## Task 4: Onboarding-Aware CSV Import Bypass

**Files:**
- Modify: `server/src/routes/menu.routes.js:18`
- Modify: `server/src/middleware/planFeatures.js` (or create onboarding-aware wrapper)

- [ ] **Step 1: Create an onboarding-bypass middleware**

Add a new route specifically for onboarding imports that skips the `csvImport` plan gate. In `server/src/routes/menu.routes.js`, add a new route before the existing import-csv route:

```javascript
// Onboarding import — skips csvImport plan gate (only works before Go Live)
router.post('/:restaurantId/menu/onboarding-import-csv', requireOwnerOrManager, async (req, res, next) => {
  const restaurant = await Restaurant.findById(req.user.restaurantId);
  if (!restaurant || restaurant.onboarding?.phase === 'live') {
    return res.status(403).json({ error: 'Onboarding import only available before Go Live. Use the regular import endpoint.' });
  }
  next();
}, menuController.importCsv);
```

Add the Restaurant import at the top of the file:

```javascript
import Restaurant from '../models/Restaurant.js';
```

- [ ] **Step 2: Commit**

```bash
git add server/src/routes/menu.routes.js
git commit -m "feat(onboarding): add onboarding CSV import route that bypasses plan gate"
```

---

## Task 5: Menu Template API

**Files:**
- Create: `server/src/data/menu-templates/north-indian.json`
- Create: `server/src/data/menu-templates/south-indian.json`
- Create: `server/src/data/menu-templates/cafe-bakery.json`
- Create: `server/src/data/menu-templates/qsr-fast-food.json`
- Create: `server/src/data/menu-templates/bar-restaurant.json`
- Create: `server/src/data/menu-templates/chinese.json`
- Create: `server/src/data/menu-templates/street-food.json`
- Create: `server/src/controllers/menuTemplate.controller.js`
- Create: `server/src/routes/menuTemplate.routes.js`
- Modify: `server/src/app.js:140-159`

- [ ] **Step 1: Create the North Indian template**

```json
{
  "id": "north-indian",
  "name": "North Indian Restaurant",
  "emoji": "🍛",
  "description": "45 items across 8 categories — dal, paneer, biryani, breads and more",
  "segments": ["restro", "restro_hotel"],
  "categories": [
    {
      "name": "Starters",
      "courseOrder": 1,
      "items": [
        { "name": "Paneer Tikka", "suggestedPrice": 220, "isVeg": true },
        { "name": "Hara Bhara Kebab", "suggestedPrice": 180, "isVeg": true },
        { "name": "Dahi Ke Sholay", "suggestedPrice": 200, "isVeg": true },
        { "name": "Aloo Tikki", "suggestedPrice": 150, "isVeg": true },
        { "name": "Chicken Tikka", "suggestedPrice": 260, "isVeg": false },
        { "name": "Mutton Seekh Kebab", "suggestedPrice": 320, "isVeg": false },
        { "name": "Tandoori Chicken Half", "suggestedPrice": 280, "isVeg": false },
        { "name": "Fish Amritsari", "suggestedPrice": 300, "isVeg": false }
      ]
    },
    {
      "name": "Soups",
      "courseOrder": 1,
      "items": [
        { "name": "Tomato Shorba", "suggestedPrice": 120, "isVeg": true },
        { "name": "Sweet Corn Soup", "suggestedPrice": 130, "isVeg": true },
        { "name": "Chicken Shorba", "suggestedPrice": 150, "isVeg": false }
      ]
    },
    {
      "name": "Main Course",
      "courseOrder": 3,
      "items": [
        { "name": "Dal Makhani", "suggestedPrice": 280, "isVeg": true },
        { "name": "Dal Tadka", "suggestedPrice": 220, "isVeg": true },
        { "name": "Paneer Butter Masala", "suggestedPrice": 280, "isVeg": true },
        { "name": "Shahi Paneer", "suggestedPrice": 260, "isVeg": true },
        { "name": "Kadai Paneer", "suggestedPrice": 260, "isVeg": true },
        { "name": "Malai Kofta", "suggestedPrice": 260, "isVeg": true },
        { "name": "Mix Veg", "suggestedPrice": 220, "isVeg": true },
        { "name": "Butter Chicken", "suggestedPrice": 320, "isVeg": false },
        { "name": "Chicken Kadai", "suggestedPrice": 300, "isVeg": false },
        { "name": "Mutton Rogan Josh", "suggestedPrice": 380, "isVeg": false },
        { "name": "Egg Curry", "suggestedPrice": 200, "isVeg": false }
      ]
    },
    {
      "name": "Biryani",
      "courseOrder": 4,
      "items": [
        { "name": "Veg Biryani", "suggestedPrice": 220, "isVeg": true },
        { "name": "Paneer Biryani", "suggestedPrice": 260, "isVeg": true },
        { "name": "Chicken Biryani", "suggestedPrice": 280, "isVeg": false },
        { "name": "Mutton Biryani", "suggestedPrice": 350, "isVeg": false },
        { "name": "Egg Biryani", "suggestedPrice": 220, "isVeg": false }
      ]
    },
    {
      "name": "Breads",
      "courseOrder": 5,
      "items": [
        { "name": "Butter Naan", "suggestedPrice": 60, "isVeg": true },
        { "name": "Garlic Naan", "suggestedPrice": 70, "isVeg": true },
        { "name": "Tandoori Roti", "suggestedPrice": 40, "isVeg": true },
        { "name": "Laccha Paratha", "suggestedPrice": 70, "isVeg": true },
        { "name": "Missi Roti", "suggestedPrice": 50, "isVeg": true }
      ]
    },
    {
      "name": "Rice",
      "courseOrder": 4,
      "items": [
        { "name": "Steamed Rice", "suggestedPrice": 120, "isVeg": true },
        { "name": "Jeera Rice", "suggestedPrice": 150, "isVeg": true },
        { "name": "Veg Pulao", "suggestedPrice": 180, "isVeg": true }
      ]
    },
    {
      "name": "Desserts",
      "courseOrder": 6,
      "items": [
        { "name": "Gulab Jamun (2pc)", "suggestedPrice": 80, "isVeg": true },
        { "name": "Rasmalai (2pc)", "suggestedPrice": 100, "isVeg": true },
        { "name": "Kheer", "suggestedPrice": 100, "isVeg": true },
        { "name": "Gajar Ka Halwa", "suggestedPrice": 120, "isVeg": true }
      ]
    },
    {
      "name": "Beverages",
      "courseOrder": 7,
      "items": [
        { "name": "Lassi Sweet", "suggestedPrice": 80, "isVeg": true },
        { "name": "Lassi Salted", "suggestedPrice": 80, "isVeg": true },
        { "name": "Chaas", "suggestedPrice": 60, "isVeg": true },
        { "name": "Soft Drink", "suggestedPrice": 40, "isVeg": true },
        { "name": "Water Bottle", "suggestedPrice": 20, "isVeg": true }
      ]
    }
  ]
}
```

- [ ] **Step 2: Create remaining 6 templates**

Create each as a JSON file in `server/src/data/menu-templates/` following the same structure. I'll provide abbreviated versions — each template should have realistic Indian menu items with sensible prices:

**south-indian.json** — segments: `["restro"]`, categories: Dosa (8 items), Idli & Vada (5), Uttapam (4), Rice (4), Curries (6), Chutneys & Sides (4), Desserts (3), Beverages (4)

**cafe-bakery.json** — segments: `["cafe"]`, categories: Hot Coffee (5), Cold Coffee (5), Tea (4), Shakes & Smoothies (5), Sandwiches (4), Pastries & Cakes (4), Snacks (3), Beverages (2)

**qsr-fast-food.json** — segments: `["qsr"]`, categories: Burgers (5), Wraps & Rolls (4), Fries & Sides (4), Combos (4), Momos (3), Pizzas (4), Beverages (4)

**bar-restaurant.json** — segments: `["bar_restro", "bar_restro_hotel"]`, categories: Starters (8), Mains (8), Breads (4), Biryani (4), Chinese (6), Desserts (4), Mocktails (6), Beverages (4), Sides (3)

**chinese.json** — segments: `["restro"]`, categories: Soups (4), Starters (6), Noodles (5), Fried Rice (4), Main Course (6), Beverages (3)

**street-food.json** — segments: `["qsr"]`, categories: Chaat (5), Momos (4), Rolls & Wraps (4), Snacks (4), Beverages (3)

Each item follows the shape: `{ "name": "...", "suggestedPrice": N, "isVeg": boolean }`

- [ ] **Step 3: Create the menu template controller**

Create `server/src/controllers/menuTemplate.controller.js`:

```javascript
import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TEMPLATES_DIR = join(__dirname, '..', 'data', 'menu-templates');

let templateCache = null;

function loadTemplates() {
  if (templateCache) return templateCache;
  const files = readdirSync(TEMPLATES_DIR).filter((f) => f.endsWith('.json'));
  templateCache = files.map((f) => {
    const data = JSON.parse(readFileSync(join(TEMPLATES_DIR, f), 'utf-8'));
    return data;
  });
  return templateCache;
}

export function listTemplates(req, res, next) {
  try {
    const templates = loadTemplates();
    const segment = req.query.segment;

    // Return metadata only (no full item lists)
    const list = templates
      .filter((t) => !segment || t.segments.includes(segment))
      .map((t) => ({
        id: t.id,
        name: t.name,
        emoji: t.emoji,
        description: t.description,
        segments: t.segments,
        itemCount: t.categories.reduce((sum, c) => sum + c.items.length, 0),
        categoryCount: t.categories.length,
        preview: t.categories.slice(0, 3).flatMap((c) => c.items.slice(0, 2).map((i) => i.name)),
      }));

    // Sort: matching segment first, then rest
    if (segment) {
      list.sort((a, b) => {
        const aMatch = a.segments.includes(segment) ? 0 : 1;
        const bMatch = b.segments.includes(segment) ? 0 : 1;
        return aMatch - bMatch;
      });
    }

    res.json(list);
  } catch (err) {
    next(err);
  }
}

export function getTemplate(req, res, next) {
  try {
    const templates = loadTemplates();
    const template = templates.find((t) => t.id === req.params.templateId);
    if (!template) {
      return res.status(404).json({ error: 'Template not found' });
    }
    res.json(template);
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Create the route file**

Create `server/src/routes/menuTemplate.routes.js`:

```javascript
import express from 'express';
import { requireOwner } from '../middleware/auth.middleware.js';
import * as menuTemplateController from '../controllers/menuTemplate.controller.js';

const router = express.Router();

router.get('/me/menu-templates', requireOwner, menuTemplateController.listTemplates);
router.get('/me/menu-templates/:templateId', requireOwner, menuTemplateController.getTemplate);

export default router;
```

- [ ] **Step 5: Mount in app.js**

In `server/src/app.js`, add after line 35 (imports):

```javascript
import menuTemplateRoutes from './routes/menuTemplate.routes.js';
```

And after line 159 (route mounting), add:

```javascript
app.use('/api/v1/restaurants', menuTemplateRoutes);
```

- [ ] **Step 6: Verify server starts**

Run: `cd server && node --check server.js`
Expected: No errors.

- [ ] **Step 7: Commit**

```bash
git add server/src/data/menu-templates/ server/src/controllers/menuTemplate.controller.js server/src/routes/menuTemplate.routes.js server/src/app.js
git commit -m "feat(onboarding): add menu template API — 7 curated Indian menu templates"
```

---

## Task 6: Column Mapper Utility (Client)

**Files:**
- Create: `client/src/pages/owner/onboarding/columnMapper.js`

- [ ] **Step 1: Create the smart column mapping utility**

```javascript
/**
 * Smart CSV/Excel column mapper for menu import.
 * 3 layers: Known POS detection → Fuzzy header matching → Content inference.
 */

// Layer 1: Known POS format signatures
const POS_FORMATS = [
  {
    name: 'PetPooja',
    detect: (headers) => headers.some((h) => h === 'itemname') && headers.some((h) => h === 'itemprice'),
    mapping: { name: 'itemname', price: 'itemprice', category: 'itemcategory', veg: 'foodtype' },
  },
  {
    name: 'POSist',
    detect: (headers) => headers.some((h) => h === 'item name') && headers.some((h) => h === 'selling price'),
    mapping: { name: 'item name', price: 'selling price', category: 'menu group', veg: 'veg/non veg' },
  },
  {
    name: 'Torqus',
    detect: (headers) => headers.some((h) => h === 'productname') && headers.some((h) => h === 'mrp'),
    mapping: { name: 'productname', price: 'mrp', category: 'category', veg: null },
  },
];

// Layer 2: Fuzzy match patterns
const FIELD_PATTERNS = {
  name: ['item name', 'dish name', 'name', 'item', 'dish', 'product', 'menu item', 'product name', 'dish name'],
  price: ['price', 'rate', 'mrp', 'cost', 'amount', 'selling price', 'sp', 'sell price'],
  category: ['category', 'type', 'group', 'section', 'course', 'menu group', 'menu category', 'food category'],
  veg: ['veg', 'is_veg', 'food type', 'veg/non-veg', 'diet', 'foodtype', 'veg nonveg', 'food_type'],
};

function normalize(s) {
  return (s || '').toString().trim().toLowerCase().replace(/[_\-\.]/g, ' ').replace(/\s+/g, ' ');
}

/**
 * Detect known POS format from headers.
 * @param {string[]} rawHeaders - Original column headers
 * @returns {{ name: string, mapping: object } | null}
 */
export function detectPosFormat(rawHeaders) {
  const normalized = rawHeaders.map(normalize);
  for (const format of POS_FORMATS) {
    if (format.detect(normalized)) {
      // Map back to original header names
      const mapping = {};
      for (const [field, pattern] of Object.entries(format.mapping)) {
        if (!pattern) continue;
        const idx = normalized.indexOf(normalize(pattern));
        if (idx !== -1) mapping[field] = rawHeaders[idx];
      }
      return { name: format.name, mapping };
    }
  }
  return null;
}

/**
 * Fuzzy match headers to fields.
 * @param {string[]} rawHeaders
 * @returns {object} mapping { name: headerName, price: headerName, ... }
 */
export function fuzzyMatchHeaders(rawHeaders) {
  const mapping = {};
  const used = new Set();

  for (const [field, patterns] of Object.entries(FIELD_PATTERNS)) {
    for (const header of rawHeaders) {
      if (used.has(header)) continue;
      const norm = normalize(header);
      const match = patterns.some((p) => norm === p || norm.includes(p) || p.includes(norm));
      if (match) {
        mapping[field] = header;
        used.add(header);
        break;
      }
    }
  }

  return mapping;
}

/**
 * Content-based inference when headers are useless.
 * @param {string[]} rawHeaders
 * @param {string[][]} rows - First 10 data rows
 * @returns {object} mapping
 */
export function inferFromContent(rawHeaders, rows) {
  if (rows.length === 0) return {};
  const mapping = {};
  const colCount = rawHeaders.length;

  const colStats = [];
  for (let c = 0; c < colCount; c++) {
    const values = rows.map((r) => (r[c] || '').toString().trim()).filter(Boolean);
    const numericCount = values.filter((v) => !isNaN(parseFloat(v.replace(/[₹,]/g, '')))).length;
    const uniqueValues = new Set(values.map((v) => v.toLowerCase()));
    const avgLen = values.reduce((s, v) => s + v.length, 0) / (values.length || 1);
    const isVegLike = values.every((v) => /^(veg|non[- ]?veg|v|nv|yes|no|true|false|vegetarian|1|0)$/i.test(v));

    colStats.push({ col: c, numericCount, uniqueCount: uniqueValues.size, avgLen, isVegLike, total: values.length });
  }

  // Veg column: all values match veg/non-veg pattern
  const vegCol = colStats.find((s) => s.isVegLike && s.total > 0);
  if (vegCol) mapping.veg = rawHeaders[vegCol.col];

  // Price column: mostly numbers
  const priceCol = colStats
    .filter((s) => !mapping.veg || rawHeaders[s.col] !== mapping.veg)
    .find((s) => s.total > 0 && s.numericCount / s.total > 0.7);
  if (priceCol) mapping.price = rawHeaders[priceCol.col];

  // Category column: few unique values (< 15), text
  const categoryCol = colStats
    .filter((s) => !Object.values(mapping).includes(rawHeaders[s.col]))
    .find((s) => s.uniqueCount > 1 && s.uniqueCount < 15 && s.numericCount / (s.total || 1) < 0.3);
  if (categoryCol) mapping.category = rawHeaders[categoryCol.col];

  // Name column: text, moderate length, most unique
  const nameCol = colStats
    .filter((s) => !Object.values(mapping).includes(rawHeaders[s.col]))
    .find((s) => s.avgLen > 3 && s.avgLen < 60 && s.numericCount / (s.total || 1) < 0.3);
  if (nameCol) mapping.name = rawHeaders[nameCol.col];

  return mapping;
}

/**
 * Main entry point: auto-map columns using all 3 layers.
 * @param {string[]} headers - Raw column headers
 * @param {string[][]} sampleRows - First 10 data rows for content inference
 * @returns {{ posFormat: string|null, mapping: object, confidence: 'high'|'medium'|'low' }}
 */
export function autoMapColumns(headers, sampleRows = []) {
  // Layer 1: Known POS
  const pos = detectPosFormat(headers);
  if (pos && pos.mapping.name && pos.mapping.price) {
    return { posFormat: pos.name, mapping: pos.mapping, confidence: 'high' };
  }

  // Layer 2: Fuzzy header matching
  const fuzzy = fuzzyMatchHeaders(headers);
  if (fuzzy.name && fuzzy.price) {
    return { posFormat: null, mapping: fuzzy, confidence: 'medium' };
  }

  // Layer 3: Content-based inference
  const inferred = inferFromContent(headers, sampleRows);
  const merged = { ...inferred, ...fuzzy }; // fuzzy overrides inferred
  const confidence = merged.name && merged.price ? 'low' : 'low';
  return { posFormat: null, mapping: merged, confidence };
}

/**
 * Normalize a raw value into our format.
 */
export function normalizePrice(raw) {
  if (raw == null || raw === '') return null;
  const cleaned = raw.toString().replace(/[₹,\s]/g, '');
  const num = parseFloat(cleaned);
  return isNaN(num) ? null : Math.round(num * 100) / 100;
}

export function normalizeVeg(raw) {
  if (raw == null || raw === '') return null;
  const val = raw.toString().trim().toLowerCase();
  if (['veg', 'v', 'yes', '1', 'true', 'vegetarian'].includes(val)) return true;
  if (['non-veg', 'non veg', 'nonveg', 'nv', 'no', '0', 'false', 'non-vegetarian'].includes(val)) return false;
  return null;
}

export function normalizeCategory(raw) {
  if (!raw || !raw.toString().trim()) return 'Uncategorized';
  return raw.toString().trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Transform mapped rows into the CSV format the server expects.
 * @param {object[]} rows - Array of { name, price, category, isVeg }
 * @returns {string} CSV string
 */
export function rowsToCsvString(rows) {
  const header = 'name,category,price,isVeg';
  const lines = rows.map((r) => {
    const name = (r.name || '').replace(/,/g, ' ');
    const category = (r.category || 'Uncategorized').replace(/,/g, ' ');
    const price = r.price ?? 0;
    const isVeg = r.isVeg === true ? 'yes' : r.isVeg === false ? 'no' : '';
    return `${name},${category},${price},${isVeg}`;
  });
  return [header, ...lines].join('\n');
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/onboarding/columnMapper.js
git commit -m "feat(onboarding): add smart column mapper — POS detection, fuzzy match, content inference"
```

---

## Task 7: QuickIdentity Page (Phase 1)

**Files:**
- Create: `client/src/pages/owner/onboarding/QuickIdentity.jsx`

- [ ] **Step 1: Create the Quick Identity registration page**

```jsx
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';

const SEGMENTS = [
  { id: 'restro', label: 'Restaurant', emoji: '🍛' },
  { id: 'cafe', label: 'Cafe', emoji: '☕' },
  { id: 'qsr', label: 'QSR', emoji: '🍔' },
  { id: 'cloud_kitchen', label: 'Cloud Kitchen', emoji: '🏠' },
  { id: 'bar_restro', label: 'Bar & Restaurant', emoji: '🍹' },
  { id: 'restro_hotel', label: 'Hotel Restaurant', emoji: '🏨' },
];

export default function QuickIdentity() {
  const navigate = useNavigate();
  const setAuth = useAuthStore((s) => s.setAuth);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    restaurantName: '',
    ownerName: '',
    phone: '',
    password: '',
    segment: '',
  });

  const handleChange = (e) => {
    setForm((p) => ({ ...p, [e.target.name]: e.target.value }));
    setError('');
  };

  const handleSegmentSelect = (segmentId) => {
    setForm((p) => ({ ...p, segment: segmentId }));
    setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.segment) {
      setError('Please select what kind of place you run');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const { data } = await axios.post('/auth/register', {
        restaurantName: form.restaurantName,
        ownerName: form.ownerName,
        phone: form.phone,
        password: form.password,
        segment: form.segment,
      });
      setAuth(data.token, data.user);
      navigate('/onboarding/menu', { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || 'Registration failed. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-bold text-gray-900">RestroBomb</h1>
          <p className="mt-2 text-gray-500">Let's get you started</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 rounded-2xl border border-gray-200 bg-white p-6 shadow-sm">
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="restaurantName" className="mb-1 block text-sm font-medium text-gray-700">
              Restaurant name
            </label>
            <input
              id="restaurantName"
              name="restaurantName"
              type="text"
              required
              value={form.restaurantName}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="Sharma's Kitchen"
            />
          </div>

          <div>
            <label htmlFor="ownerName" className="mb-1 block text-sm font-medium text-gray-700">
              Your name
            </label>
            <input
              id="ownerName"
              name="ownerName"
              type="text"
              required
              value={form.ownerName}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="Raj Sharma"
            />
          </div>

          <div>
            <label htmlFor="phone" className="mb-1 block text-sm font-medium text-gray-700">
              Phone <span className="text-gray-400">(this is your login)</span>
            </label>
            <input
              id="phone"
              name="phone"
              type="tel"
              required
              value={form.phone}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="98765 43210"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-1 block text-sm font-medium text-gray-700">
              Password
            </label>
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={6}
              value={form.password}
              onChange={handleChange}
              className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              placeholder="Min 6 characters"
            />
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-gray-700">What kind of place?</p>
            <div className="grid grid-cols-3 gap-2">
              {SEGMENTS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleSegmentSelect(s.id)}
                  className={`flex flex-col items-center gap-1 rounded-xl border-2 px-3 py-3 text-center transition active:scale-[0.97] ${
                    form.segment === s.id
                      ? 'border-primary-600 bg-primary-50 text-primary-900'
                      : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                  }`}
                >
                  <span className="text-2xl">{s.emoji}</span>
                  <span className="text-xs font-semibold">{s.label}</span>
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
          >
            {loading ? 'Creating...' : 'Create my restaurant →'}
          </button>

          <p className="text-center text-sm text-gray-500">
            Already have an account?{' '}
            <a href="/login" className="font-medium text-primary-600 hover:text-primary-700">
              Log in
            </a>
          </p>
        </form>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/onboarding/QuickIdentity.jsx
git commit -m "feat(onboarding): add QuickIdentity — Phase 1 registration with segment cards"
```

---

## Task 8: MenuFirst Path Picker (Phase 2)

**Files:**
- Create: `client/src/pages/owner/onboarding/MenuFirst.jsx`

- [ ] **Step 1: Create the menu path picker**

```jsx
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import MenuImportFile from './MenuImportFile.jsx';
import MenuQuickAdd from './MenuQuickAdd.jsx';
import MenuTemplate from './MenuTemplate.jsx';

const PATHS = [
  { id: 'file', emoji: '📄', label: 'I have a file', desc: 'CSV or Excel from POS / spreadsheet' },
  { id: 'type', emoji: '✏️', label: "I'll type it in", desc: 'Quick-add, one item at a time' },
  { id: 'template', emoji: '📋', label: 'Start with a template', desc: 'Pick a ready-made menu, adjust prices' },
  { id: 'skip', emoji: '⏭️', label: 'Skip for now', desc: "I'll add the menu later" },
];

export default function MenuFirst() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const [selectedPath, setSelectedPath] = useState(null);

  const handleSkip = async () => {
    try {
      await axios.patch('/restaurants/me/onboarding', { phase: 'launchpad' });
      navigate('/launchpad', { replace: true });
    } catch {
      navigate('/launchpad', { replace: true });
    }
  };

  const handleMenuDone = async () => {
    try {
      await axios.patch('/restaurants/me/onboarding', {
        phase: 'launchpad',
        completedStep: 'menu',
      });
    } catch {
      // Continue even if tracking fails
    }
    navigate('/launchpad', { replace: true });
  };

  if (selectedPath === 'file') {
    return <MenuImportFile onDone={handleMenuDone} onBack={() => setSelectedPath(null)} />;
  }
  if (selectedPath === 'type') {
    return <MenuQuickAdd onDone={handleMenuDone} onBack={() => setSelectedPath(null)} />;
  }
  if (selectedPath === 'template') {
    return <MenuTemplate onDone={handleMenuDone} onBack={() => setSelectedPath(null)} />;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-8">
          <p className="text-sm font-medium text-primary-600">Step 2 of 3</p>
          <h1 className="mt-1 text-2xl font-bold text-gray-900">How do you want to add your menu?</h1>
        </div>

        <div className="space-y-3">
          {PATHS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => (p.id === 'skip' ? handleSkip() : setSelectedPath(p.id))}
              className="flex w-full items-start gap-4 rounded-2xl border border-gray-200 bg-white p-4 text-left transition hover:border-gray-300 hover:shadow-sm active:scale-[0.99]"
            >
              <span className="mt-0.5 text-2xl">{p.emoji}</span>
              <div>
                <p className="text-sm font-semibold text-gray-900">{p.label}</p>
                <p className="mt-0.5 text-sm text-gray-500">{p.desc}</p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/onboarding/MenuFirst.jsx
git commit -m "feat(onboarding): add MenuFirst — Phase 2 path picker (file/type/template/skip)"
```

---

## Task 9: MenuImportFile — Smart CSV/Excel Import

**Files:**
- Create: `client/src/pages/owner/onboarding/MenuImportFile.jsx`

- [ ] **Step 1: Install SheetJS for xlsx parsing**

Run: `cd client && npm install xlsx`

- [ ] **Step 2: Create the import file component**

```jsx
import { useState, useRef, useCallback } from 'react';
import { read, utils } from 'xlsx';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import {
  autoMapColumns,
  normalizePrice,
  normalizeVeg,
  normalizeCategory,
  rowsToCsvString,
} from './columnMapper.js';

export default function MenuImportFile({ onDone, onBack }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const fileInputRef = useRef(null);

  const [step, setStep] = useState('upload'); // 'upload' | 'mapping' | 'preview' | 'importing' | 'done'
  const [rawHeaders, setRawHeaders] = useState([]);
  const [rawRows, setRawRows] = useState([]);
  const [mapResult, setMapResult] = useState(null); // { posFormat, mapping, confidence }
  const [mapping, setMapping] = useState({}); // user-editable { name: 'Header', price: 'Header', ... }
  const [parsedItems, setParsedItems] = useState([]);
  const [editingIdx, setEditingIdx] = useState(null);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [error, setError] = useState('');

  const handleFileSelect = useCallback((file) => {
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const workbook = read(data, { type: 'array' });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const json = utils.sheet_to_json(sheet, { header: 1, defval: '' });

        if (json.length < 2) {
          setError('File appears empty or has only headers');
          return;
        }

        const headers = json[0].map((h) => String(h).trim());
        const rows = json.slice(1).filter((r) => r.some((c) => c !== ''));

        setRawHeaders(headers);
        setRawRows(rows);

        // Auto-map
        const result = autoMapColumns(headers, rows.slice(0, 10));
        setMapResult(result);
        setMapping(result.mapping);

        if (result.confidence === 'high') {
          // Skip mapping UI, go to preview
          buildPreview(result.mapping, headers, rows);
          setStep('preview');
        } else {
          setStep('mapping');
        }
      } catch (err) {
        setError('Could not read file. Please check it\'s a valid CSV or Excel file.');
      }
    };
    reader.readAsArrayBuffer(file);
  }, []);

  const buildPreview = useCallback((currentMapping, headers, rows) => {
    const nameIdx = headers.indexOf(currentMapping.name);
    const priceIdx = headers.indexOf(currentMapping.price);
    const catIdx = currentMapping.category ? headers.indexOf(currentMapping.category) : -1;
    const vegIdx = currentMapping.veg ? headers.indexOf(currentMapping.veg) : -1;

    const items = rows.map((row, i) => {
      const name = nameIdx >= 0 ? String(row[nameIdx] || '').trim() : '';
      const price = priceIdx >= 0 ? normalizePrice(row[priceIdx]) : null;
      const category = catIdx >= 0 ? normalizeCategory(row[catIdx]) : 'Uncategorized';
      const isVeg = vegIdx >= 0 ? normalizeVeg(row[vegIdx]) : null;
      const errors = [];
      if (!name) errors.push('Missing name');
      if (price === null) errors.push('Invalid price');
      return { idx: i, name, price, category, isVeg, errors, included: errors.length === 0 };
    });

    setParsedItems(items);
  }, []);

  const handleMappingChange = (field, headerName) => {
    setMapping((prev) => ({ ...prev, [field]: headerName || undefined }));
  };

  const handleMappingConfirm = () => {
    if (!mapping.name || !mapping.price) {
      setError('Name and Price columns are required');
      return;
    }
    buildPreview(mapping, rawHeaders, rawRows);
    setStep('preview');
  };

  const handleItemEdit = (idx, field, value) => {
    setParsedItems((prev) =>
      prev.map((item) => {
        if (item.idx !== idx) return item;
        const updated = { ...item, [field]: value };
        updated.errors = [];
        if (!updated.name) updated.errors.push('Missing name');
        if (updated.price === null || updated.price === undefined) updated.errors.push('Invalid price');
        updated.included = updated.errors.length === 0;
        return updated;
      })
    );
    setEditingIdx(null);
  };

  const handleImport = async () => {
    const validItems = parsedItems.filter((i) => i.included);
    if (validItems.length === 0) {
      setError('No valid items to import');
      return;
    }
    setImporting(true);
    setError('');
    try {
      const csv = rowsToCsvString(validItems);
      const { data } = await axios.post(
        `/restaurants/${restaurantId}/menu/onboarding-import-csv`,
        { csv, mode: 'merge' }
      );
      setImportResult(data);
      setStep('done');
    } catch (err) {
      setError(err.response?.data?.error || 'Import failed. Please try again.');
    } finally {
      setImporting(false);
    }
  };

  // --- RENDER ---

  if (step === 'done') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
        <div className="w-full max-w-md text-center">
          <div className="text-5xl">🎉</div>
          <h2 className="mt-4 text-2xl font-bold text-gray-900">Menu imported!</h2>
          <p className="mt-2 text-gray-600">
            {importResult?.created || 0} items added
            {importResult?.updated ? `, ${importResult.updated} updated` : ''}
          </p>
          <button
            type="button"
            onClick={onDone}
            className="mt-6 rounded-lg bg-primary-600 px-6 py-3 text-sm font-semibold text-white transition hover:bg-primary-700"
          >
            Continue to setup →
          </button>
        </div>
      </div>
    );
  }

  if (step === 'preview') {
    const validCount = parsedItems.filter((i) => i.included).length;
    const errorCount = parsedItems.filter((i) => !i.included).length;
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-2xl">
          <button type="button" onClick={() => setStep('mapping')} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
            ← Back to mapping
          </button>
          <h2 className="text-xl font-bold text-gray-900">
            {validCount} items ready{errorCount > 0 ? ` · ${errorCount} need fixes` : ''}
          </h2>
          {mapResult?.posFormat && (
            <p className="mt-1 text-sm text-green-600">Recognized as {mapResult.posFormat} export</p>
          )}
          {error && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
          <div className="mt-4 space-y-2">
            {parsedItems.map((item) => (
              <div
                key={item.idx}
                className={`flex items-center justify-between rounded-xl border p-3 ${
                  item.included ? 'border-gray-200 bg-white' : 'border-amber-200 bg-amber-50'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {item.isVeg !== null && (
                      <span className={`inline-block h-2.5 w-2.5 rounded-sm ${item.isVeg ? 'bg-green-600' : 'bg-red-500'}`} />
                    )}
                    <span className="text-sm font-medium text-gray-900 truncate">
                      {item.name || '(no name)'}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-500">
                    <span>{item.category}</span>
                    {item.price !== null && <span>· ₹{item.price}</span>}
                  </div>
                  {item.errors.length > 0 && (
                    <p className="mt-1 text-xs text-amber-700">{item.errors.join(', ')} — tap to fix</p>
                  )}
                </div>
                {!item.included && (
                  <button
                    type="button"
                    onClick={() => setEditingIdx(item.idx)}
                    className="ml-2 rounded-lg border border-amber-300 bg-white px-3 py-1 text-xs font-medium text-amber-700"
                  >
                    Fix
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="mt-6 flex gap-3">
            <button
              type="button"
              onClick={handleImport}
              disabled={importing || validCount === 0}
              className="flex-1 rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
            >
              {importing ? 'Importing...' : `Import ${validCount} items →`}
            </button>
          </div>
          {errorCount > 0 && (
            <p className="mt-2 text-center text-xs text-gray-400">
              {errorCount} items with errors will be skipped
            </p>
          )}
        </div>
      </div>
    );
  }

  if (step === 'mapping') {
    const fields = [
      { key: 'name', label: 'Item name', required: true },
      { key: 'price', label: 'Price', required: true },
      { key: 'category', label: 'Category', required: false },
      { key: 'veg', label: 'Veg / Non-veg', required: false },
    ];
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-lg">
          <button type="button" onClick={() => { setStep('upload'); setRawHeaders([]); setRawRows([]); }} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
            ← Upload a different file
          </button>
          <h2 className="text-xl font-bold text-gray-900">
            Match your columns to ours
          </h2>
          <p className="mt-1 text-sm text-gray-500">We found {rawRows.length} rows in your file</p>
          {error && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
          <div className="mt-6 space-y-4">
            {fields.map((f) => (
              <div key={f.key} className="flex items-center gap-3">
                <label className="w-28 shrink-0 text-sm font-medium text-gray-700">
                  {f.label} {f.required && <span className="text-red-500">*</span>}
                </label>
                <span className="text-gray-400">→</span>
                <select
                  value={mapping[f.key] || ''}
                  onChange={(e) => handleMappingChange(f.key, e.target.value)}
                  className="flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
                >
                  <option value="">{f.required ? 'Select column...' : '(skip)'}</option>
                  {rawHeaders.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
                {mapping[f.key] && <span className="text-green-600">✓</span>}
              </div>
            ))}
          </div>
          <button
            type="button"
            onClick={handleMappingConfirm}
            className="mt-6 w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700"
          >
            Preview items →
          </button>
        </div>
      </div>
    );
  }

  // step === 'upload'
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 px-4 py-12">
      <div className="w-full max-w-md">
        <button type="button" onClick={onBack} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
          ← Back
        </button>
        <h2 className="text-xl font-bold text-gray-900">Upload your menu file</h2>
        <p className="mt-1 text-sm text-gray-500">CSV or Excel — we'll figure out the rest</p>
        {error && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
        <div
          className="mt-6 flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-gray-300 bg-white p-8 text-center transition hover:border-primary-400"
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); handleFileSelect(e.dataTransfer.files[0]); }}
        >
          <span className="text-4xl">📄</span>
          <p className="text-sm text-gray-600">Drag and drop your file here</p>
          <p className="text-xs text-gray-400">or</p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
          >
            Browse files
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.xlsx,.xls,.txt"
            className="hidden"
            onChange={(e) => handleFileSelect(e.target.files?.[0])}
          />
          <p className="text-xs text-gray-400">Supports CSV, XLSX, XLS</p>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/onboarding/MenuImportFile.jsx
git commit -m "feat(onboarding): add MenuImportFile — smart CSV/Excel import with column mapping and preview"
```

---

## Task 10: MenuQuickAdd — Rapid-Fire Item Entry

**Files:**
- Create: `client/src/pages/owner/onboarding/MenuQuickAdd.jsx`

- [ ] **Step 1: Create the quick-add component**

```jsx
import { useState, useRef, useEffect } from 'react';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';

const DEFAULT_CATEGORIES = ['Starters', 'Main Course', 'Biryani', 'Breads', 'Desserts', 'Beverages'];

export default function MenuQuickAdd({ onDone, onBack }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;
  const nameRef = useRef(null);

  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ name: '', price: '', category: '', isVeg: true });
  const [categories, setCategories] = useState(DEFAULT_CATEGORIES);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    nameRef.current?.focus();
  }, [items.length]);

  const handleAdd = async (e) => {
    e.preventDefault();
    if (!form.name.trim() || !form.price) {
      setError('Name and price are required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const category = form.category || 'Uncategorized';
      await axios.post(`/restaurants/${restaurantId}/menu/items`, {
        name: form.name.trim(),
        price: parseFloat(form.price),
        category,
        isVeg: form.isVeg,
      });

      setItems((prev) => [{ name: form.name.trim(), price: form.price, category, isVeg: form.isVeg }, ...prev]);

      // Add category if new
      if (category && !categories.includes(category)) {
        setCategories((prev) => [...prev, category]);
      }

      setForm({ name: '', price: '', category: form.category, isVeg: form.isVeg });
    } catch (err) {
      setError(err.response?.data?.error || 'Failed to add item');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-md">
        <button type="button" onClick={onBack} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
          ← Back
        </button>
        <h2 className="text-xl font-bold text-gray-900">Add items ({items.length} added)</h2>
        <p className="mt-1 text-sm text-gray-500">Add items quickly — you can enhance them later</p>

        {error && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

        <form onSubmit={handleAdd} className="mt-5 space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
          <input
            ref={nameRef}
            type="text"
            placeholder="Item name"
            value={form.name}
            onChange={(e) => { setForm((p) => ({ ...p, name: e.target.value })); setError(''); }}
            className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
          />
          <div className="flex gap-3">
            <input
              type="number"
              placeholder="₹ Price"
              value={form.price}
              onChange={(e) => setForm((p) => ({ ...p, price: e.target.value }))}
              className="w-28 rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
              min="0"
              step="1"
            />
            <select
              value={form.category}
              onChange={(e) => setForm((p) => ({ ...p, category: e.target.value }))}
              className="flex-1 rounded-lg border border-gray-300 px-3 py-2.5 text-sm focus:border-primary-500 focus:outline-none focus:ring-1 focus:ring-primary-500"
            >
              <option value="">Category</option>
              {categories.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                checked={form.isVeg}
                onChange={() => setForm((p) => ({ ...p, isVeg: true }))}
                className="accent-green-600"
              />
              <span className="inline-block h-3 w-3 rounded-sm bg-green-600" />
              Veg
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                checked={!form.isVeg}
                onChange={() => setForm((p) => ({ ...p, isVeg: false }))}
                className="accent-red-500"
              />
              <span className="inline-block h-3 w-3 rounded-sm bg-red-500" />
              Non-veg
            </label>
          </div>
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
          >
            {saving ? 'Adding...' : '+ Add item'}
          </button>
        </form>

        {items.length > 0 && (
          <>
            <div className="mt-5 space-y-2">
              <p className="text-sm font-medium text-gray-500">Recently added</p>
              {items.slice(0, 10).map((item, i) => (
                <div key={i} className="flex items-center justify-between rounded-lg border border-gray-200 bg-white px-3 py-2">
                  <div className="flex items-center gap-2 text-sm">
                    <span className={`inline-block h-2.5 w-2.5 rounded-sm ${item.isVeg ? 'bg-green-600' : 'bg-red-500'}`} />
                    <span className="font-medium text-gray-900">{item.name}</span>
                    {item.category && <span className="text-gray-400">· {item.category}</span>}
                  </div>
                  <span className="text-sm font-medium text-gray-900">₹{item.price}</span>
                </div>
              ))}
              {items.length > 10 && (
                <p className="text-center text-xs text-gray-400">+{items.length - 10} more</p>
              )}
            </div>
            <button
              type="button"
              onClick={onDone}
              className="mt-6 w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700"
            >
              Done — continue to setup →
            </button>
          </>
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/onboarding/MenuQuickAdd.jsx
git commit -m "feat(onboarding): add MenuQuickAdd — rapid-fire item entry"
```

---

## Task 11: MenuTemplate — Template Picker & Customizer

**Files:**
- Create: `client/src/pages/owner/onboarding/MenuTemplate.jsx`

- [ ] **Step 1: Create the template picker and customizer**

```jsx
import { useState, useEffect } from 'react';
import axios from '../../../api/axiosInstance.js';
import { useAuthStore } from '../../../store/authStore.js';
import { rowsToCsvString } from './columnMapper.js';

export default function MenuTemplate({ onDone, onBack }) {
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [items, setItems] = useState([]); // { name, price, category, isVeg, courseOrder, enabled }
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    axios.get('/restaurants/me/menu-templates')
      .then(({ data }) => setTemplates(data))
      .catch(() => setError('Failed to load templates'))
      .finally(() => setLoading(false));
  }, []);

  const handleSelectTemplate = async (templateId) => {
    setLoading(true);
    try {
      const { data } = await axios.get(`/restaurants/me/menu-templates/${templateId}`);
      setSelectedTemplate(data);
      const flatItems = data.categories.flatMap((cat) =>
        cat.items.map((item) => ({
          name: item.name,
          price: item.suggestedPrice,
          category: cat.name,
          isVeg: item.isVeg,
          courseOrder: cat.courseOrder,
          enabled: true,
        }))
      );
      setItems(flatItems);
    } catch {
      setError('Failed to load template');
    } finally {
      setLoading(false);
    }
  };

  const handleToggleItem = (idx) => {
    setItems((prev) => prev.map((item, i) => (i === idx ? { ...item, enabled: !item.enabled } : item)));
  };

  const handlePriceChange = (idx, value) => {
    setItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, price: parseFloat(value) || 0 } : item))
    );
  };

  const handleImport = async () => {
    const enabledItems = items.filter((i) => i.enabled);
    if (enabledItems.length === 0) {
      setError('Select at least one item');
      return;
    }
    setImporting(true);
    setError('');
    try {
      const csv = rowsToCsvString(enabledItems);
      await axios.post(`/restaurants/${restaurantId}/menu/onboarding-import-csv`, {
        csv,
        mode: 'merge',
      });
      onDone();
    } catch (err) {
      setError(err.response?.data?.error || 'Import failed');
    } finally {
      setImporting(false);
    }
  };

  // Template picker
  if (!selectedTemplate) {
    return (
      <div className="min-h-screen bg-gray-50 px-4 py-8">
        <div className="mx-auto max-w-md">
          <button type="button" onClick={onBack} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
            ← Back
          </button>
          <h2 className="text-xl font-bold text-gray-900">Pick a template close to your menu</h2>
          {error && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
          {loading ? (
            <div className="mt-6 flex justify-center"><div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" /></div>
          ) : (
            <div className="mt-5 space-y-3">
              {templates.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => handleSelectTemplate(t.id)}
                  className="flex w-full items-start gap-4 rounded-2xl border border-gray-200 bg-white p-4 text-left transition hover:border-gray-300 hover:shadow-sm active:scale-[0.99]"
                >
                  <span className="mt-0.5 text-2xl">{t.emoji}</span>
                  <div>
                    <p className="text-sm font-semibold text-gray-900">{t.name}</p>
                    <p className="mt-0.5 text-xs text-gray-500">
                      {t.itemCount} items · {t.categoryCount} categories
                    </p>
                    <p className="mt-1 text-xs text-gray-400">
                      {t.preview.join(', ')}...
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // Template customizer
  const enabledCount = items.filter((i) => i.enabled).length;
  const categories = [...new Set(items.map((i) => i.category))];

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-2xl">
        <button type="button" onClick={() => setSelectedTemplate(null)} className="mb-4 text-sm text-gray-500 hover:text-gray-700">
          ← Pick a different template
        </button>
        <h2 className="text-xl font-bold text-gray-900">{selectedTemplate.name}</h2>
        <p className="mt-1 text-sm text-gray-500">
          {items.length} items — adjust prices and remove what you don't serve
        </p>
        {error && <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}

        <div className="mt-5 space-y-6">
          {categories.map((cat) => {
            const catItems = items.filter((i) => i.category === cat);
            return (
              <div key={cat}>
                <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-gray-500">
                  {cat} ({catItems.filter((i) => i.enabled).length})
                </h3>
                <div className="space-y-1">
                  {catItems.map((item) => {
                    const idx = items.indexOf(item);
                    return (
                      <div
                        key={idx}
                        className={`flex items-center gap-3 rounded-lg border px-3 py-2 transition ${
                          item.enabled ? 'border-gray-200 bg-white' : 'border-gray-100 bg-gray-50 opacity-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleItem(idx)}
                          className="shrink-0 text-sm"
                          aria-label={item.enabled ? 'Remove' : 'Add back'}
                        >
                          {item.enabled ? '✓' : '✕'}
                        </button>
                        <span className={`inline-block h-2.5 w-2.5 shrink-0 rounded-sm ${item.isVeg ? 'bg-green-600' : 'bg-red-500'}`} />
                        <span className={`flex-1 text-sm ${item.enabled ? 'text-gray-900' : 'text-gray-400 line-through'}`}>
                          {item.name}
                        </span>
                        <div className="flex items-center gap-1">
                          <span className="text-sm text-gray-400">₹</span>
                          <input
                            type="number"
                            value={item.price}
                            onChange={(e) => handlePriceChange(idx, e.target.value)}
                            disabled={!item.enabled}
                            className="w-16 rounded border border-gray-200 px-2 py-1 text-right text-sm focus:border-primary-500 focus:outline-none disabled:bg-gray-50"
                            min="0"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        <div className="sticky bottom-0 mt-6 border-t border-gray-200 bg-gray-50 py-4">
          <button
            type="button"
            onClick={handleImport}
            disabled={importing || enabledCount === 0}
            className="w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-primary-700 disabled:opacity-50"
          >
            {importing ? 'Importing...' : `Use this menu (${enabledCount} items) →`}
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add client/src/pages/owner/onboarding/MenuTemplate.jsx
git commit -m "feat(onboarding): add MenuTemplate — template picker with price editing and item toggling"
```

---

## Task 12: Launchpad Page (Phase 3)

**Files:**
- Create: `client/src/pages/owner/Launchpad.jsx`
- Create: `client/src/components/owner/LaunchpadStep.jsx`

- [ ] **Step 1: Create LaunchpadStep — expandable checklist item**

```jsx
import { useState } from 'react';

export default function LaunchpadStep({
  label,
  description,
  completed,
  locked,
  lockReason,
  children,
  completedSummary,
  actionLabel,
  onAction,
}) {
  const [expanded, setExpanded] = useState(false);

  if (locked) {
    return (
      <div className="rounded-xl border border-gray-100 bg-gray-50 p-4">
        <div className="flex items-center gap-3">
          <span className="text-lg">🔒</span>
          <div>
            <p className="text-sm font-medium text-gray-400">{label}</p>
            {lockReason && <p className="text-xs text-gray-400">{lockReason}</p>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border transition ${completed ? 'border-green-200 bg-green-50/50' : 'border-gray-200 bg-white'}`}>
      <button
        type="button"
        onClick={() => !completed && setExpanded(!expanded)}
        className="flex w-full items-center gap-3 p-4 text-left"
      >
        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
          completed ? 'bg-green-600 text-white' : 'border-2 border-gray-300 text-gray-400'
        }`}>
          {completed ? '✓' : ''}
        </span>
        <div className="flex-1 min-w-0">
          <p className={`text-sm font-semibold ${completed ? 'text-green-900' : 'text-gray-900'}`}>{label}</p>
          {completed && completedSummary && (
            <p className="mt-0.5 text-xs text-green-700">{completedSummary}</p>
          )}
          {!completed && description && (
            <p className="mt-0.5 text-xs text-gray-500">{description}</p>
          )}
        </div>
        {completed && onAction && actionLabel && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onAction(); }}
            className="shrink-0 text-xs font-medium text-primary-600 hover:text-primary-700"
          >
            {actionLabel}
          </button>
        )}
        {!completed && (
          <svg className={`h-4 w-4 shrink-0 text-gray-400 transition ${expanded ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        )}
      </button>
      {expanded && !completed && children && (
        <div className="border-t border-gray-100 px-4 pb-4 pt-3">
          {children}
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Create Launchpad page**

```jsx
import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from '../../api/axiosInstance.js';
import { useAuthStore } from '../../store/authStore.js';
import LaunchpadStep from '../../components/owner/LaunchpadStep.jsx';

export default function Launchpad() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const restaurantId = user?.restaurantId;

  const [restaurant, setRestaurant] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tableCount, setTableCount] = useState(5);
  const [tableAc, setTableAc] = useState(false);
  const [tableCreating, setTableCreating] = useState(false);
  const [printerType, setPrinterType] = useState('none');
  const [printerSaving, setPrinterSaving] = useState(false);
  const [addressForm, setAddressForm] = useState({ city: '', address: '', gstin: '', email: '' });
  const [addressSaving, setAddressSaving] = useState(false);
  const [goingLive, setGoingLive] = useState(false);

  const fetchRestaurant = useCallback(async () => {
    try {
      const { data } = await axios.get('/restaurants/me');
      setRestaurant(data);
      setAddressForm({
        city: data.city || '',
        address: data.address || '',
        gstin: data.gstin || '',
        email: data.owner?.email?.includes('@placeholder') ? '' : (data.owner?.email || ''),
      });
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchRestaurant(); }, [fetchRestaurant]);

  const steps = restaurant?.onboarding?.completedSteps || [];
  const isComplete = (step) => steps.includes(step);

  const markStep = async (step) => {
    try {
      await axios.patch('/restaurants/me/onboarding', { completedStep: step });
      setRestaurant((prev) => ({
        ...prev,
        onboarding: {
          ...prev.onboarding,
          completedSteps: [...(prev.onboarding?.completedSteps || []), step],
        },
      }));
    } catch {
      // continue
    }
  };

  const handleCreateTables = async () => {
    setTableCreating(true);
    try {
      await axios.post(`/restaurants/${restaurantId}/tables/bulk`, {
        count: tableCount,
        isAc: tableAc,
        capacity: 4,
      });
      await markStep('tables');
      fetchRestaurant();
    } catch {
      // handle
    } finally {
      setTableCreating(false);
    }
  };

  const handleSavePrinter = async () => {
    setPrinterSaving(true);
    try {
      await axios.patch('/restaurants/me', { settings: { printerType } });
      await markStep('printer');
      fetchRestaurant();
    } catch {
      // handle
    } finally {
      setPrinterSaving(false);
    }
  };

  const handleSaveAddress = async () => {
    setAddressSaving(true);
    try {
      const patch = { city: addressForm.city, address: addressForm.address };
      if (addressForm.gstin) patch.gstin = addressForm.gstin;
      if (addressForm.email && !addressForm.email.includes('@placeholder')) {
        patch['owner.email'] = addressForm.email;
      }
      await axios.patch('/restaurants/me', patch);
      await markStep('address');
      fetchRestaurant();
    } catch {
      // handle
    } finally {
      setAddressSaving(false);
    }
  };

  const handleGoLive = async () => {
    setGoingLive(true);
    try {
      await axios.patch('/restaurants/me/onboarding', { phase: 'live' });
      navigate('/dashboard', { replace: true });
    } catch {
      // handle
    } finally {
      setGoingLive(false);
    }
  };

  const essentialsDone = isComplete('restaurant') && isComplete('menu') && isComplete('tables');

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-600 border-t-transparent" />
      </div>
    );
  }

  const completedCount = steps.length;
  const totalSteps = 7;

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-8">
      <div className="mx-auto max-w-lg">
        <h1 className="text-2xl font-bold text-gray-900">{restaurant?.name}</h1>
        <div className="mt-3 flex items-center gap-3">
          <div className="h-2 flex-1 rounded-full bg-gray-200">
            <div
              className="h-2 rounded-full bg-primary-600 transition-all"
              style={{ width: `${(completedCount / totalSteps) * 100}%` }}
            />
          </div>
          <span className="text-sm font-medium text-gray-500">{completedCount}/{totalSteps}</span>
        </div>

        <h2 className="mt-8 mb-4 text-sm font-semibold uppercase tracking-wide text-gray-500">
          Get ready to launch
        </h2>

        <div className="space-y-3">
          <LaunchpadStep
            label="Create your restaurant"
            completed={isComplete('restaurant')}
            completedSummary={`${restaurant?.name} · ${restaurant?.segment || 'Restaurant'}`}
          />

          <LaunchpadStep
            label="Add your menu"
            completed={isComplete('menu')}
            completedSummary="Menu added"
            actionLabel="Edit menu →"
            onAction={() => navigate('/menu')}
            description="Add items, prices, and categories"
          >
            <button
              type="button"
              onClick={() => navigate('/onboarding/menu')}
              className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Add menu now
            </button>
          </LaunchpadStep>

          <LaunchpadStep
            label="Set up tables / counter"
            completed={isComplete('tables')}
            description="How many tables or ordering spots?"
          >
            <div className="space-y-3">
              <div className="flex items-center gap-3">
                <label className="text-sm text-gray-700">Tables:</label>
                <input
                  type="number"
                  value={tableCount}
                  onChange={(e) => setTableCount(Math.max(1, parseInt(e.target.value) || 1))}
                  className="w-20 rounded-lg border border-gray-300 px-3 py-2 text-sm"
                  min="1"
                  max="100"
                />
                <label className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="checkbox" checked={tableAc} onChange={(e) => setTableAc(e.target.checked)} />
                  AC section
                </label>
              </div>
              <button
                type="button"
                onClick={handleCreateTables}
                disabled={tableCreating}
                className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"
              >
                {tableCreating ? 'Creating...' : `Create ${tableCount} tables`}
              </button>
            </div>
          </LaunchpadStep>

          <LaunchpadStep
            label="Download QR codes"
            completed={isComplete('qr')}
            description="Print and place on tables"
          >
            <button
              type="button"
              onClick={async () => {
                navigate('/tables');
                await markStep('qr');
              }}
              className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white"
            >
              Go to tables → download QR PDF
            </button>
          </LaunchpadStep>

          <LaunchpadStep
            label="Add your address & details"
            completed={isComplete('address')}
            description="City, address, GSTIN, email"
          >
            <div className="space-y-3">
              <input placeholder="City" value={addressForm.city} onChange={(e) => setAddressForm((p) => ({ ...p, city: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <input placeholder="Address" value={addressForm.address} onChange={(e) => setAddressForm((p) => ({ ...p, address: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <input placeholder="GSTIN (optional)" value={addressForm.gstin} onChange={(e) => setAddressForm((p) => ({ ...p, gstin: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <input placeholder="Email" type="email" value={addressForm.email} onChange={(e) => setAddressForm((p) => ({ ...p, email: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <button type="button" onClick={handleSaveAddress} disabled={addressSaving} className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                {addressSaving ? 'Saving...' : 'Save details'}
              </button>
            </div>
          </LaunchpadStep>

          <LaunchpadStep
            label="Configure printer"
            completed={isComplete('printer')}
            description="Thermal receipt printer"
          >
            <div className="space-y-3">
              <select value={printerType} onChange={(e) => setPrinterType(e.target.value)} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
                <option value="none">No printer</option>
                <option value="browser">Browser print</option>
                <option value="network">Network printer</option>
                <option value="lan">LAN printer</option>
                <option value="usb">USB printer</option>
              </select>
              <button type="button" onClick={handleSavePrinter} disabled={printerSaving} className="w-full rounded-lg bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                {printerSaving ? 'Saving...' : 'Save printer config'}
              </button>
            </div>
          </LaunchpadStep>

          <LaunchpadStep
            label="Place a test order"
            completed={isComplete('testOrder')}
            description="Scan your own QR, place an order, see it on screen"
          >
            <p className="mb-3 text-sm text-gray-600">
              Download your QR codes, scan one with your phone, and place a test order to see the full customer experience.
            </p>
            <button
              type="button"
              onClick={async () => {
                await markStep('testOrder');
                fetchRestaurant();
              }}
              className="w-full rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700"
            >
              I've tested it ✓
            </button>
          </LaunchpadStep>
        </div>

        <div className="mt-8">
          <button
            type="button"
            onClick={handleGoLive}
            disabled={!essentialsDone || goingLive}
            className="w-full rounded-xl bg-primary-600 px-4 py-4 text-base font-bold text-white transition hover:bg-primary-700 disabled:opacity-40"
          >
            {goingLive ? 'Going live...' : '🚀 Go Live'}
          </button>
          {!essentialsDone && (
            <p className="mt-2 text-center text-xs text-gray-400">
              Complete restaurant, menu, and tables to go live
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/Launchpad.jsx client/src/components/owner/LaunchpadStep.jsx
git commit -m "feat(onboarding): add Launchpad — persistent checklist with inline forms and Go Live"
```

---

## Task 13: Wire Routes & Redirect Logic

**Files:**
- Modify: `client/src/App.jsx`
- Modify: `client/src/layouts/OwnerLayout.jsx`

- [ ] **Step 1: Update App.jsx routes**

In `client/src/App.jsx`, add imports at the top (after line 5):

```javascript
import QuickIdentity from './pages/owner/onboarding/QuickIdentity.jsx';
import MenuFirst from './pages/owner/onboarding/MenuFirst.jsx';
import Launchpad from './pages/owner/Launchpad.jsx';
```

Replace line 52 (`/register` redirect):

```javascript
<Route path="/register" element={<QuickIdentity />} />
```

Inside the `<Route path="/" element={<OwnerLayout />}>` block (after line 77, the onboarding route), add:

```javascript
<Route path="onboarding/menu" element={<MenuFirst />} />
<Route path="launchpad" element={<Launchpad />} />
```

- [ ] **Step 2: Add onboarding-aware redirect in OwnerLayout**

In `client/src/layouts/OwnerLayout.jsx`, inside the `OwnerLayout` component (after the restaurant fetch around line 98), add redirect logic based on onboarding phase:

```javascript
  // Onboarding phase redirects
  const onboardingPhase = restaurant?.onboarding?.phase;
  const currentPath = location.pathname;

  if (restaurant && onboardingPhase && onboardingPhase !== 'live') {
    const allowedPaths = ['/onboarding', '/onboarding/menu', '/launchpad', '/menu', '/tables', '/settings'];
    const isAllowed = allowedPaths.some((p) => currentPath.startsWith(p));
    if (!isAllowed) {
      if (onboardingPhase === 'menu') return <Navigate to="/onboarding/menu" replace />;
      if (onboardingPhase === 'launchpad') return <Navigate to="/launchpad" replace />;
    }
  }
```

Add this after the existing role-based redirects (after line 108) and before `const sidebarGroups`.

- [ ] **Step 3: Add Launchpad to sidebar nav**

In `client/src/layouts/OwnerLayout.jsx`, in the `NAV_GROUPS` array, inside the 'Settings' section (around line 54), add after the `Setup` entry:

```javascript
    { to: '/launchpad', label: 'Setup Guide', roles: ['owner', 'manager'] },
```

- [ ] **Step 4: Update login to include onboarding redirect**

In `client/src/pages/owner/OwnerLogin.jsx`, after successful login, check `onboardingPhase` from the response and redirect accordingly. Find the login success handler and update the navigation:

```javascript
// After: setAuth(data.token, data.user);
// Replace the navigate call with:
const phase = data.onboardingPhase;
if (phase === 'menu') {
  navigate('/onboarding/menu', { replace: true });
} else if (phase === 'launchpad') {
  navigate('/launchpad', { replace: true });
} else {
  navigate('/dashboard', { replace: true });
}
```

- [ ] **Step 5: Verify client builds**

Run: `cd client && npm run build 2>&1 | tail -20`
Expected: Build succeeds.

- [ ] **Step 6: Commit**

```bash
git add client/src/App.jsx client/src/layouts/OwnerLayout.jsx client/src/pages/owner/OwnerLogin.jsx
git commit -m "feat(onboarding): wire routes — register→menu→launchpad→dashboard flow with phase redirects"
```

---

## Task 14: Smoke Test

**Files:** None (testing only)

- [ ] **Step 1: Start servers**

Run: `cd server && npm run dev` (in one terminal)
Run: `cd client && npm run dev` (in another terminal)

- [ ] **Step 2: Test Quick Identity (Phase 1)**

Navigate to `http://localhost:5173/register`. Verify:
- 5-field form with segment cards
- Submit creates restaurant, redirects to `/onboarding/menu`
- No email required

- [ ] **Step 3: Test Menu First (Phase 2)**

Verify 4 path options render. Test each:
- **Template path:** Select a template, edit prices, toggle items, import
- **Quick add:** Add 3-4 items, verify they appear in recently added, tap Done
- **File import:** Upload a CSV, verify column mapping, preview, import
- **Skip:** Verify redirect to `/launchpad`

- [ ] **Step 4: Test Launchpad (Phase 3)**

Verify:
- Completed steps (restaurant, menu) show as checked
- Incomplete steps expand inline with forms
- Tables: create tables inline, step completes
- Address: fill and save, step completes
- Go Live button disabled until 3 essentials done
- Go Live redirects to dashboard

- [ ] **Step 5: Test login redirect**

Log out, log back in. Verify redirect goes to the correct phase (menu/launchpad/dashboard based on onboarding state).

- [ ] **Step 6: Commit any fixes**

```bash
git add -A
git commit -m "fix(onboarding): smoke test fixes"
```

---

## Summary

| Task | What | Depends On |
|------|------|-----------|
| 1 | Onboarding schema (server) | — |
| 2 | Simplified registration (server) | Task 1 |
| 3 | Onboarding update endpoint (server) | Task 1 |
| 4 | CSV import plan-gate bypass (server) | Task 1 |
| 5 | Menu template API + data (server) | — |
| 6 | Column mapper utility (client) | — |
| 7 | QuickIdentity page (client) | Task 2 |
| 8 | MenuFirst path picker (client) | — |
| 9 | MenuImportFile (client) | Tasks 4, 6 |
| 10 | MenuQuickAdd (client) | — |
| 11 | MenuTemplate (client) | Task 5 |
| 12 | Launchpad page (client) | Task 3 |
| 13 | Wire routes & redirects (client) | Tasks 7, 8, 12 |
| 14 | Smoke test | Task 13 |

Tasks 1-6 are server + utility work (mostly independent). Tasks 7-12 are UI components (independent except where noted). Task 13 wires everything. Task 14 validates.

Parallelizable groups:
- **Group A (server):** Tasks 1 → 2, 3, 4 (sequential after 1), Task 5 (independent)
- **Group B (client utilities):** Task 6 (independent)
- **Group C (client pages):** Tasks 7, 8, 10 (independent), Task 9 (needs 4+6), Task 11 (needs 5), Task 12 (needs 3)
- **Group D (integration):** Task 13 → 14
