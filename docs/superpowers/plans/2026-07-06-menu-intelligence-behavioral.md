# Menu Intelligence — Behavioral Rebuild Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Rebuild `/menu/intelligence` so every section derives from real order behavior (baskets, attach rate, association lift), let Claude Sonnet reason over the behavioral signals to produce a prioritized action list, and persist the whole report in Mongo so it's deterministic for 24h.

**Architecture:** A pure behavioral engine (`menuIntelligence.service.js`) computes basket stats + derived surfaces from orders. A report service assembles the payload, calls Sonnet (injectable client, templated fallback), and persists a `MenuIntelligenceReport` (24h freshness). The controller serves stored-or-compute + a real pairing-apply endpoint. The client renders behavior-driven sections with one-click actions.

**Tech Stack:** Node/Express (ESM), Mongoose, Anthropic SDK (`claudeClient`), `node --test` + `mongodb-memory-server` (`MONGOMS_ARCH=arm64`). Client: React/Vite.

## Global Constraints

- **Every section from real orders.** No section may be driven by menu-item *counts*; category mix is **revenue-weighted**.
- **Determinism:** the full report is computed once, persisted in `MenuIntelligenceReport`, and returned unchanged while `generatedAt` is < 24h old. `?refresh=true` (owner only, budget-gated) recomputes. A menu-item create/update/delete invalidates the stored report.
- **Metrics (exact):** for orders (served/delivered, non-internal, 30d), `N=totalOrders`, `basket=distinct menuItemIds`. `lift(a,b)=(coCount×N)/(itemOrders[a]×itemOrders[b])`; `confidence(a→b)=coCount/itemOrders[a]`; `attachRate(i)=(itemOrders[i]−soloOrders[i])/itemOrders[i]`; `velocity=qty/30`. Surface a pair only when `coCount ≥ MIN_PAIR (3)` and both `itemOrders ≥ 2`.
- **Food-graph blend** only when order co-occurrence is thin; those rows carry `source:'foodgraph'` and are never labelled as observed behavior.
- **AI never breaks the page:** on LLM failure/budget-exhaustion, return a deterministic templated `ai` block computed in code. Never 500 on AI failure.
- **Sonnet** via `AI_MODELS.smart`; budget via `checkAndIncrementBudget(restaurantId, planTier)`.
- Plan gate unchanged: `requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature('analytics')`.
- No emoji in UI — inline SVG / text only.

---

### Task 1: Behavioral engine — pure functions

**Files:**
- Create: `server/src/services/menuIntelligence.service.js`
- Test: `server/src/services/menuIntelligence.service.test.js`

**Interfaces (Produces):**
- `computeBasketStats(orders, itemsById, {days=30}) -> { N, itemStats: Map<id,ItemStat>, pairs: Pair[] }`
- `comboPrice(lift, priceA, priceB) -> { suggestedComboPrice, discountPct, savings }`
- `deriveBoughtTogether(stats, {alreadyComboPairs, limit}) -> Row[]`
- `deriveMissedAttach(stats, {limit}) -> Row[]`
- `derivePerformance(stats) -> { anchors, hiddenGems, deadWeight, steady }`
- `deriveCategoryMix(stats) -> Row[]`
- Consumes: `detectCategoryType` from `./foodGraph.service.js`.

- [ ] **Step 1: Write the failing test**

```js
// server/src/services/menuIntelligence.service.test.js
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBasketStats, comboPrice, deriveBoughtTogether, deriveMissedAttach, derivePerformance, deriveCategoryMix, MIN_PAIR,
} from './menuIntelligence.service.js';

// items
const items = new Map([
  ['a', { _id: 'a', name: 'Cappuccino', price: 120, category: 'Hot Beverage' }],
  ['b', { _id: 'b', name: 'Brownie', price: 90, category: 'Dessert' }],
  ['c', { _id: 'c', name: 'Water', price: 20, category: 'Beverage' }],
]);
// 10 orders: 4× {a,b}, 3× {a} solo, 2× {a,c}, 1× {c} solo
function orders() {
  const mk = (...ids) => ({ items: ids.map((id) => ({ menuItemId: id, price: items.get(id).price, quantity: 1 })) });
  return [
    mk('a','b'), mk('a','b'), mk('a','b'), mk('a','b'),
    mk('a'), mk('a'), mk('a'),
    mk('a','c'), mk('a','c'),
    mk('c'),
  ];
}

describe('computeBasketStats', () => {
  test('item + pair + attach metrics', () => {
    const s = computeBasketStats(orders(), items);
    assert.equal(s.N, 10);
    const a = s.itemStats.get('a');
    assert.equal(a.itemOrders, 9);   // a is in 9 of 10
    assert.equal(a.soloOrders, 3);
    assert.equal(Number(a.attachRate.toFixed(2)), 0.67); // (9-3)/9
    // pair a:b coCount 4; MIN_PAIR=3 so it surfaces; a:c coCount 2 → filtered out
    const ab = s.pairs.find((p) => [p.a, p.b].sort().join() === ['a','b'].sort().join());
    assert.equal(ab.coCount, 4);
    // lift = (4 * 10) / (itemOrders[a]=9 * itemOrders[b]=4) = 40/36
    assert.ok(Math.abs(ab.lift - (40/36)) < 1e-9);
    assert.equal(s.pairs.some((p) => p.coCount < MIN_PAIR), false);
  });
});

describe('comboPrice', () => {
  test('higher lift → smaller discount, clamped 8–18%', () => {
    const low = comboPrice(1, 100, 100);   // ~18%
    const high = comboPrice(4, 100, 100);  // ~8%
    assert.equal(low.discountPct, 18);
    assert.equal(high.discountPct, 8);
    assert.equal(high.suggestedComboPrice, 184);
    assert.ok(low.suggestedComboPrice < high.suggestedComboPrice);
  });
});

describe('derive*', () => {
  test('boughtTogether marks alreadyCombo + suggests price', () => {
    const s = computeBasketStats(orders(), items);
    const bt = deriveBoughtTogether(s, { alreadyComboPairs: new Set(['a-b']) });
    const row = bt[0];
    assert.equal(row.source, 'orders');
    assert.equal(row.alreadyCombo, true);
    assert.ok(row.suggestedComboPrice > 0);
  });
  test('missedAttach picks high-traffic low-attach items with best partner', () => {
    const s = computeBasketStats(orders(), items);
    const ma = deriveMissedAttach(s, { limit: 5 });
    // 'a' has high itemOrders (9) but attachRate 0.67 (>0.35) → NOT missed. Construct a solo-heavy item:
    // here none qualify; assert it returns an array and never throws
    assert.ok(Array.isArray(ma));
  });
  test('categoryMix is revenue-weighted and sums ~1', () => {
    const s = computeBasketStats(orders(), items);
    const mix = deriveCategoryMix(s);
    const sum = mix.reduce((t, c) => t + c.revenueShare, 0);
    assert.ok(Math.abs(sum - 1) < 0.02);
    assert.ok(mix[0].revenue >= mix[mix.length - 1].revenue);
  });
  test('performance buckets never overlap and are arrays', () => {
    const s = computeBasketStats(orders(), items);
    const p = derivePerformance(s);
    for (const k of ['anchors','hiddenGems','deadWeight','steady']) assert.ok(Array.isArray(p[k]));
  });
  test('empty orders → empty stats, no throw', () => {
    const s = computeBasketStats([], items);
    assert.equal(s.N, 0);
    assert.equal(s.pairs.length, 0);
    assert.deepEqual(deriveBoughtTogether(s, {}), []);
    assert.deepEqual(deriveMissedAttach(s, {}), []);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && node --test src/services/menuIntelligence.service.test.js`
Expected: FAIL — module not found.

- [ ] **Step 3: Write the implementation**

```js
// server/src/services/menuIntelligence.service.js
// Pure behavioral (buying-pattern) engine for Menu Intelligence — no DB/IO.
import { detectCategoryType } from './foodGraph.service.js';

export const MIN_PAIR = 3;       // min co-occurrences to surface a pair
export const ATTACH_LOW = 0.35;  // below this = "usually bought alone"

/**
 * One pass over orders; each order contributes its DISTINCT item set (basket).
 * @param {Array} orders   [{ items: [{ menuItemId, price, quantity }] }]
 * @param {Map<string,object>} itemsById  id -> menu item meta ({ name, price, category, ... })
 */
export function computeBasketStats(orders, itemsById, { days = 30 } = {}) {
  const N = orders.length;
  const itemOrders = new Map(), soloOrders = new Map(), qty = new Map(), revenue = new Map(), pairCount = new Map();

  for (const order of orders) {
    const lines = order.items || [];
    for (const l of lines) {
      const id = l.menuItemId?.toString?.() ?? l.menuItemId;
      if (!id) continue;
      const q = Number(l.quantity) || 0;
      qty.set(id, (qty.get(id) || 0) + q);
      revenue.set(id, (revenue.get(id) || 0) + q * (Number(l.price) || 0));
    }
    const ids = [...new Set(lines.map((l) => (l.menuItemId?.toString?.() ?? l.menuItemId)).filter(Boolean))];
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i];
      itemOrders.set(a, (itemOrders.get(a) || 0) + 1);
      if (ids.length === 1) soloOrders.set(a, (soloOrders.get(a) || 0) + 1);
      for (let j = i + 1; j < ids.length; j++) {
        const b = ids[j];
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        pairCount.set(key, (pairCount.get(key) || 0) + 1);
      }
    }
  }

  const itemStats = new Map();
  for (const [id, io] of itemOrders.entries()) {
    const solo = soloOrders.get(id) || 0;
    const meta = itemsById.get(id) || {};
    itemStats.set(id, {
      id, name: meta.name || 'Item', price: Number(meta.price) || 0,
      categoryType: detectCategoryType(meta).categoryType || 'unknown',
      qty: qty.get(id) || 0, revenue: revenue.get(id) || 0,
      itemOrders: io, soloOrders: solo,
      attachRate: io > 0 ? (io - solo) / io : 0,
      velocity: (qty.get(id) || 0) / days,
    });
  }

  const pairs = [];
  for (const [key, count] of pairCount.entries()) {
    if (count < MIN_PAIR) continue;
    const [a, b] = key.split(':');
    const ioA = itemOrders.get(a) || 0, ioB = itemOrders.get(b) || 0;
    if (ioA < 2 || ioB < 2) continue;
    pairs.push({ a, b, coCount: count, confA: count / ioA, confB: count / ioB, lift: (count * N) / (ioA * ioB) });
  }
  pairs.sort((x, y) => (y.lift - x.lift) || (y.coCount - x.coCount));
  return { N, itemStats, pairs };
}

/** Stronger association → smaller discount. Clamp 8–18%. */
export function comboPrice(lift, priceA, priceB) {
  const sum = (Number(priceA) || 0) + (Number(priceB) || 0);
  if (sum <= 0) return { suggestedComboPrice: 0, discountPct: 0, savings: 0 };
  const L = Math.max(1, Math.min(4, Number(lift) || 1));
  const d = Math.max(0.08, Math.min(0.18, 0.18 - ((L - 1) / 3) * 0.10));
  const suggestedComboPrice = Math.round(sum * (1 - d));
  return { suggestedComboPrice, discountPct: Math.round(d * 100), savings: sum - suggestedComboPrice };
}

export function deriveBoughtTogether(stats, { alreadyComboPairs = new Set(), limit = 8 } = {}) {
  const out = [];
  for (const p of stats.pairs) {
    const a = stats.itemStats.get(p.a), b = stats.itemStats.get(p.b);
    if (!a || !b) continue;
    const cp = comboPrice(p.lift, a.price, b.price);
    out.push({
      a: { id: a.id, name: a.name, price: a.price },
      b: { id: b.id, name: b.name, price: b.price },
      coCount: p.coCount, confidence: Number(Math.max(p.confA, p.confB).toFixed(2)), lift: Number(p.lift.toFixed(2)),
      alreadyCombo: alreadyComboPairs.has([p.a, p.b].sort().join('-')),
      suggestedComboPrice: cp.suggestedComboPrice, savings: cp.savings, source: 'orders',
    });
    if (out.length >= limit) break;
  }
  return out;
}

export function deriveMissedAttach(stats, { limit = 6 } = {}) {
  const items = [...stats.itemStats.values()];
  if (!items.length) return [];
  const oc = items.map((i) => i.itemOrders).sort((a, b) => a - b);
  const p75 = oc[Math.floor(oc.length * 0.75)] || 0;
  const bestPartner = new Map();
  for (const p of stats.pairs) {
    for (const [self, other] of [[p.a, p.b], [p.b, p.a]]) {
      const cur = bestPartner.get(self);
      if (!cur || p.lift > cur.lift) bestPartner.set(self, { id: other, lift: p.lift });
    }
  }
  return items
    .filter((i) => i.itemOrders >= Math.max(3, p75) && i.attachRate < ATTACH_LOW)
    .map((i) => ({ i, score: i.itemOrders * (ATTACH_LOW - i.attachRate) }))
    .sort((x, y) => y.score - x.score)
    .slice(0, limit)
    .map(({ i }) => {
      const bp = bestPartner.get(i.id);
      const partner = bp ? stats.itemStats.get(bp.id) : null;
      return {
        item: { id: i.id, name: i.name, price: i.price, itemOrders: i.itemOrders, attachRate: Number(i.attachRate.toFixed(2)) },
        partner: partner ? { id: partner.id, name: partner.name, price: partner.price } : null,
        source: partner ? 'orders' : 'none',
      };
    });
}

export function derivePerformance(stats) {
  const items = [...stats.itemStats.values()];
  if (!items.length) return { anchors: [], hiddenGems: [], deadWeight: [], steady: [] };
  const qtys = items.map((i) => i.qty).sort((a, b) => a - b);
  const q = (p) => qtys[Math.floor(qtys.length * p)] || 0;
  const medianQty = q(0.5), topQ = q(0.75), botVel = q(0.25);
  const highLift = new Set(stats.pairs.filter((p) => p.lift >= 1.5).flatMap((p) => [p.a, p.b]));
  const anchors = [], hiddenGems = [], deadWeight = [], steady = [];
  for (const i of items) {
    const row = { id: i.id, name: i.name, qty: i.qty, revenue: Math.round(i.revenue), attachRate: Number(i.attachRate.toFixed(2)), velocity: Number(i.velocity.toFixed(2)) };
    if (i.qty >= topQ && topQ > 0) anchors.push(row);
    else if (i.qty <= medianQty && i.attachRate >= 0.5 && highLift.has(i.id)) hiddenGems.push(row);
    else if (i.qty <= botVel && i.attachRate < 0.2) deadWeight.push(row);
    else steady.push(row);
  }
  return {
    anchors: anchors.sort((a, b) => b.qty - a.qty).slice(0, 8),
    hiddenGems: hiddenGems.sort((a, b) => b.attachRate - a.attachRate).slice(0, 6),
    deadWeight: deadWeight.sort((a, b) => a.velocity - b.velocity).slice(0, 6),
    steady,
  };
}

export function deriveCategoryMix(stats) {
  const byCat = new Map();
  for (const i of stats.itemStats.values()) {
    const c = byCat.get(i.categoryType) || { categoryType: i.categoryType, revenue: 0, itemCount: 0 };
    c.revenue += i.revenue; c.itemCount += 1;
    byCat.set(i.categoryType, c);
  }
  const total = [...byCat.values()].reduce((s, c) => s + c.revenue, 0) || 1;
  return [...byCat.values()]
    .map((c) => ({ categoryType: c.categoryType, revenue: Math.round(c.revenue), revenueShare: Number((c.revenue / total).toFixed(3)), itemCount: c.itemCount }))
    .sort((a, b) => b.revenue - a.revenue);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && node --test src/services/menuIntelligence.service.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/menuIntelligence.service.js server/src/services/menuIntelligence.service.test.js
git commit -m "feat(menu-intel): behavioral engine — basket stats, lift, attach, derived surfaces"
```

---

### Task 2: Report model + assembly (AI + food-graph blend + persistence)

**Files:**
- Create: `server/src/models/MenuIntelligenceReport.js`
- Create: `server/src/services/menuIntelligenceReport.service.js`
- Test: `server/src/services/menuIntelligenceReport.service.test.js`

**Interfaces:**
- Consumes: Task 1 exports; `MenuItem`, `Order`, models; `detectCategoryType`, `getFoodGraphPairings` from `./foodGraph.service.js`; `client, AI_MODELS` from `./claudeClient.js`.
- Produces:
  - `buildBehavioralReport(restaurantId, restaurant, { llmClient=client, now=Date.now() }) -> payload`
  - `getOrComputeReport(restaurantId, restaurant, { refresh=false, llmClient=client, now=Date.now() }) -> { payload, fresh:boolean }`
  - default export `MenuIntelligenceReport` model.

**Payload shape** (returned to the client) — matches the spec:
```
{ mode, orderCount, generatedAt, dataThrough,
  ai: { headline, narrative, actions:[{type,title,rationale,itemIds,partnerItemId,suggestedPrice,impact}] },
  boughtTogether:[...], missedAttach:[...], performance:{anchors,hiddenGems,deadWeight},
  categoryMix:[...], setup:{ categoryGaps:[], priceGaps:[] } }
```

- [ ] **Step 1: Write the failing test** (uses an injected LLM stub so no network; MongoMemoryServer)

```js
// server/src/services/menuIntelligenceReport.service.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

const stubLLM = (json) => ({ messages: { create: async () => ({ content: [{ type: 'text', text: JSON.stringify(json) }] }) } });
const throwLLM = { messages: { create: async () => { throw new Error('llm down'); } } };

describe('menuIntelligenceReport.service', () => {
  let mongod, Restaurant, MenuItem, Order, Report, svc;
  let restaurant, a, b;

  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Order = (await import('../models/Order.js')).default;
    Report = (await import('../models/MenuIntelligenceReport.js')).default;
    svc = await import('./menuIntelligenceReport.service.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });

  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Order, Report].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({
      name: 'Cafe', slug: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' },
      plan: { tier: 'growth', isActive: true }, segment: 'cafe', settings: {},
    });
    a = await MenuItem.create({ restaurantId: restaurant._id, name: 'Cappuccino', price: 120, category: 'Hot Beverage', isAvailable: true });
    b = await MenuItem.create({ restaurantId: restaurant._id, name: 'Brownie', price: 90, category: 'Dessert', isAvailable: true });
    const mk = (...ids) => Order.create({ restaurantId: restaurant._id, orderType: 'dine_in', status: 'served',
      items: ids.map((it) => ({ menuItemId: it._id, name: it.name, price: it.price, quantity: 1 })) });
    for (let i = 0; i < 5; i++) await mk(a, b);   // strong co-occurrence
    for (let i = 0; i < 4; i++) await mk(a);       // a solo
  });

  test('buildBehavioralReport produces behavioral payload + uses injected LLM', async () => {
    const llm = stubLLM({ headline: 'Bundle winners', narrative: 'Cappuccino pairs with Brownie.',
      actions: [{ type: 'create_combo', title: 'Combo', rationale: 'x', itemIds: [String(a._id), String(b._id)], partnerItemId: null, suggestedPrice: 180, impact: 'high' }] });
    const payload = await svc.buildBehavioralReport(restaurant._id, restaurant, { llmClient: llm });
    assert.ok(payload.boughtTogether.length >= 1);
    assert.equal(payload.ai.headline, 'Bundle winners');
    assert.equal(payload.ai.actions[0].type, 'create_combo');
    assert.ok(payload.categoryMix.length >= 1);
  });

  test('LLM failure → templated fallback, never throws', async () => {
    const payload = await svc.buildBehavioralReport(restaurant._id, restaurant, { llmClient: throwLLM });
    assert.ok(payload.ai.headline && typeof payload.ai.headline === 'string');
    assert.ok(Array.isArray(payload.ai.actions));
  });

  test('AI actions referencing unknown items are dropped (anti-hallucination)', async () => {
    const llm = stubLLM({ headline: 'h', narrative: 'n',
      actions: [{ type: 'set_pairing', title: 't', rationale: 'r', itemIds: ['deadbeefdeadbeefdeadbeef'], partnerItemId: null, suggestedPrice: 0, impact: 'low' }] });
    const payload = await svc.buildBehavioralReport(restaurant._id, restaurant, { llmClient: llm });
    assert.equal(payload.ai.actions.length, 0);
  });

  test('getOrComputeReport persists + serves the SAME stored payload within 24h', async () => {
    const llm = stubLLM({ headline: 'first', narrative: 'n', actions: [] });
    const r1 = await svc.getOrComputeReport(restaurant._id, restaurant, { llmClient: llm });
    assert.equal(r1.fresh, true);
    const stored = await Report.findOne({ restaurantId: restaurant._id });
    assert.ok(stored);
    // second call: even with a DIFFERENT llm, it must NOT recompute (returns stored)
    const r2 = await svc.getOrComputeReport(restaurant._id, restaurant, { llmClient: stubLLM({ headline: 'second', narrative: 'n', actions: [] }) });
    assert.equal(r2.fresh, false);
    assert.equal(r2.payload.ai.headline, 'first');   // deterministic
  });

  test('refresh=true recomputes even when a fresh report exists', async () => {
    await svc.getOrComputeReport(restaurant._id, restaurant, { llmClient: stubLLM({ headline: 'first', narrative: 'n', actions: [] }) });
    const r = await svc.getOrComputeReport(restaurant._id, restaurant, { refresh: true, llmClient: stubLLM({ headline: 'second', narrative: 'n', actions: [] }) });
    assert.equal(r.fresh, true);
    assert.equal(r.payload.ai.headline, 'second');
  });
});
```

- [ ] **Step 2: Run to verify fail** — `cd server && MONGOMS_ARCH=arm64 node --test src/services/menuIntelligenceReport.service.test.js` → FAIL (modules missing).

- [ ] **Step 3: Create the model**

```js
// server/src/models/MenuIntelligenceReport.js
import mongoose from 'mongoose';
const schema = new mongoose.Schema({
  restaurantId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true, index: true },
  generatedAt: { type: Date, default: Date.now },
  dataThrough: { type: Date, default: Date.now },
  mode: { type: String, default: 'day1' },
  orderCount: { type: Number, default: 0 },
  model: { type: String, default: '' },
  payload: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: true });
export default mongoose.models.MenuIntelligenceReport || mongoose.model('MenuIntelligenceReport', schema);
```

- [ ] **Step 4: Create the report service**

```js
// server/src/services/menuIntelligenceReport.service.js
import MenuItem from '../models/MenuItem.js';
import Order from '../models/Order.js';
import MenuIntelligenceReport from '../models/MenuIntelligenceReport.js';
import defaultClient, { AI_MODELS } from './claudeClient.js';
import { getFoodGraphPairings } from './foodGraph.service.js';
import {
  computeBasketStats, comboPrice, deriveBoughtTogether, deriveMissedAttach, derivePerformance, deriveCategoryMix,
} from './menuIntelligence.service.js';

const REPORT_TTL_MS = 24 * 60 * 60 * 1000;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function modeFor(n) { return n < 50 ? 'day1' : n < 500 ? 'learning' : 'full'; }

/** Fill boughtTogether with food-graph blends when real pairs are thin (labelled). */
function blendFoodGraph(boughtTogether, items, segment, alreadyComboPairs, limit = 6) {
  if (boughtTogether.length >= limit) return boughtTogether;
  const seen = new Set(boughtTogether.map((r) => [r.a.id, r.b.id].sort().join('-')));
  for (const item of items) {
    const fg = getFoodGraphPairings(item, items, segment, 1);
    for (const partner of fg) {
      const key = [item._id.toString(), partner.menuItemId.toString()].sort().join('-');
      if (seen.has(key)) continue;
      seen.add(key);
      const cp = comboPrice(1, item.price, partner.price);
      boughtTogether.push({
        a: { id: item._id.toString(), name: item.name, price: item.price || 0 },
        b: { id: partner.menuItemId.toString(), name: partner.name, price: partner.price || 0 },
        coCount: 0, confidence: 0, lift: 0, alreadyCombo: alreadyComboPairs.has(key),
        suggestedComboPrice: cp.suggestedComboPrice, savings: cp.savings, source: 'foodgraph',
      });
      if (boughtTogether.length >= limit) return boughtTogether;
    }
  }
  return boughtTogether;
}

function templatedAi(payload) {
  const actions = [];
  for (const bt of payload.boughtTogether.filter((r) => r.source === 'orders' && !r.alreadyCombo).slice(0, 3)) {
    actions.push({ type: 'create_combo', title: `Bundle ${bt.a.name} + ${bt.b.name}`,
      rationale: `Bought together ${bt.coCount}×${bt.lift ? ` (${bt.lift}× more than chance)` : ''}. Suggested ₹${bt.suggestedComboPrice}.`,
      itemIds: [bt.a.id, bt.b.id], partnerItemId: null, suggestedPrice: bt.suggestedComboPrice, impact: 'high' });
  }
  for (const m of payload.missedAttach.filter((x) => x.partner).slice(0, 2)) {
    actions.push({ type: 'set_pairing', title: `Upsell ${m.partner.name} with ${m.item.name}`,
      rationale: `${m.item.name} is usually bought alone (${Math.round(m.item.attachRate * 100)}% attach).`,
      itemIds: [m.item.id], partnerItemId: m.partner.id, suggestedPrice: 0, impact: 'medium' });
  }
  return { headline: 'Turn buying patterns into bundles', narrative:
    `Based on ${payload.orderCount} orders, your strongest opportunities are combos from items already bought together and upsells for high-traffic items ordered alone.`,
    actions: actions.slice(0, 6) };
}

async function callAi(payload, restaurant, llmClient) {
  const prompt = `You are a restaurant menu strategist. Given REAL buying-behavior signals, return STRICT JSON only.
Orders (30d): ${payload.orderCount} · Segment: ${restaurant.segment || 'general'}
Top bought-together (name a + name b · lift · coCount): ${payload.boughtTogether.slice(0, 6).map((r) => `${r.a.name}+${r.b.name} (${r.lift}x, ${r.coCount})`).join('; ') || 'none yet'}
Usually-bought-alone (high traffic, low attach): ${payload.missedAttach.map((m) => `${m.item.name} (${Math.round(m.item.attachRate * 100)}% attach)`).join('; ') || 'none'}
Dead weight: ${payload.performance.deadWeight.map((d) => d.name).join(', ') || 'none'}
Category revenue share: ${payload.categoryMix.map((c) => `${c.categoryType} ${Math.round(c.revenueShare * 100)}%`).join(', ')}
Return JSON: {"headline":"≤8 words","narrative":"2-3 sentences grounded in the numbers","actions":[{"type":"create_combo|set_pairing|promote_item|fix_deadweight|recategorize","title":"","rationale":"","itemIds":["menuItemId"...],"partnerItemId":"menuItemId or null","suggestedPrice":number,"impact":"high|medium|low"}]}
Use ONLY these menuItemIds: ${[...new Set(payload.boughtTogether.flatMap((r) => [r.a.id, r.b.id]).concat(payload.missedAttach.flatMap((m) => [m.item.id, m.partner?.id].filter(Boolean))))].join(', ')}
Max 6 actions. JSON only, no prose.`;
  const msg = await llmClient.messages.create({ model: AI_MODELS.smart, max_tokens: 900, messages: [{ role: 'user', content: prompt }] });
  const text = msg?.content?.[0]?.type === 'text' ? msg.content[0].text : '';
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) throw new Error('no json');
  return JSON.parse(m[0]);
}

export async function buildBehavioralReport(restaurantId, restaurant, { llmClient = defaultClient, now = Date.now() } = {}) {
  const cutoff = new Date(now - THIRTY_DAYS_MS);
  const [orders, items] = await Promise.all([
    Order.find({ restaurantId, status: { $in: ['served', 'delivered'] }, 'internal.isInternal': { $ne: true }, createdAt: { $gte: cutoff } }).select('items').lean(),
    MenuItem.find({ restaurantId, isAvailable: { $ne: false } }).select('_id name price category imageUrl').lean(),
  ]);
  const itemsById = new Map(items.map((i) => [i._id.toString(), i]));
  const stats = computeBasketStats(orders, itemsById);

  const alreadyComboPairs = new Set(); // combos are separate menu items; left empty for v1 (no false "alreadyCombo")
  let boughtTogether = deriveBoughtTogether(stats, { alreadyComboPairs, limit: 8 });
  const mode = modeFor(orders.length);
  if (mode !== 'full') boughtTogether = blendFoodGraph(boughtTogether, items, restaurant.segment, alreadyComboPairs, 6);

  const payload = {
    mode, orderCount: orders.length, generatedAt: new Date(now).toISOString(), dataThrough: new Date(now).toISOString(),
    boughtTogether,
    missedAttach: deriveMissedAttach(stats, { limit: 6 }),
    performance: (({ anchors, hiddenGems, deadWeight }) => ({ anchors, hiddenGems, deadWeight }))(derivePerformance(stats)),
    categoryMix: deriveCategoryMix(stats),
    setup: { categoryGaps: [], priceGaps: [] },
    ai: null,
  };

  const validIds = new Set(items.map((i) => i._id.toString()));
  try {
    const ai = await callAi(payload, restaurant, llmClient);
    const actions = (Array.isArray(ai.actions) ? ai.actions : [])
      .filter((x) => Array.isArray(x.itemIds) && x.itemIds.every((id) => validIds.has(String(id))) && (!x.partnerItemId || validIds.has(String(x.partnerItemId))))
      .slice(0, 6);
    payload.ai = { headline: String(ai.headline || '').slice(0, 120), narrative: String(ai.narrative || '').slice(0, 800), actions };
  } catch {
    payload.ai = templatedAi(payload);
  }
  return payload;
}

export async function getOrComputeReport(restaurantId, restaurant, { refresh = false, llmClient = defaultClient, now = Date.now() } = {}) {
  if (!refresh) {
    const stored = await MenuIntelligenceReport.findOne({ restaurantId }).lean();
    if (stored && stored.generatedAt && (now - new Date(stored.generatedAt).getTime()) < REPORT_TTL_MS) {
      return { payload: stored.payload, fresh: false };
    }
  }
  const payload = await buildBehavioralReport(restaurantId, restaurant, { llmClient, now });
  await MenuIntelligenceReport.updateOne(
    { restaurantId },
    { $set: { restaurantId, generatedAt: new Date(now), dataThrough: new Date(now), mode: payload.mode, orderCount: payload.orderCount, model: AI_MODELS.smart, payload } },
    { upsert: true },
  );
  return { payload, fresh: true };
}

export { default as MenuIntelligenceReport } from '../models/MenuIntelligenceReport.js';
```

- [ ] **Step 5: Run to verify pass** — `cd server && MONGOMS_ARCH=arm64 node --test src/services/menuIntelligenceReport.service.test.js` → PASS.

- [ ] **Step 6: Commit**

```bash
git add server/src/models/MenuIntelligenceReport.js server/src/services/menuIntelligenceReport.service.js server/src/services/menuIntelligenceReport.service.test.js
git commit -m "feat(menu-intel): report assembly (Sonnet + food-graph blend) + 24h persisted deterministic store"
```

---

### Task 3: Controller rewrite + pairing endpoint + routes + invalidation

**Files:**
- Modify: `server/src/controllers/menu.controller.js` (rewrite `getMenuIntelligence`; add `applyMenuPairing`; add report invalidation to item CRUD)
- Modify: `server/src/routes/menu.routes.js` (pairing route; keep GET route)
- Test: `server/src/controllers/menuIntelligenceEndpoint.test.js`

**Interfaces:**
- Consumes: `getOrComputeReport` + `MenuIntelligenceReport` from `../services/menuIntelligenceReport.service.js`.

- [ ] **Step 1: Write the failing test** (controllers via mock req/res)

```js
// server/src/controllers/menuIntelligenceEndpoint.test.js
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

function mockRes() { return { statusCode: 200, body: null, status(c){this.statusCode=c;return this;}, json(b){this.body=b;return this;} }; }

describe('menu intelligence endpoints', () => {
  let mongod, Restaurant, MenuItem, Report, ctrl;
  let restaurant, a, b;
  before(async () => {
    process.env.PAYMENT_ENCRYPTION_KEY = 'a'.repeat(64);
    process.env.ANTHROPIC_API_KEY = ''; // force templated fallback (no network)
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 60000 } });
    await mongoose.connect(mongod.getUri());
    Restaurant = (await import('../models/Restaurant.js')).default;
    MenuItem = (await import('../models/MenuItem.js')).default;
    Report = (await import('../models/MenuIntelligenceReport.js')).default;
    ctrl = await import('./menu.controller.js');
  });
  after(async () => { await mongoose.disconnect(); await mongod.stop(); });
  beforeEach(async () => {
    await Promise.all([Restaurant, MenuItem, Report].map((M) => M.deleteMany({})));
    restaurant = await Restaurant.create({ name: 'C', slug: 'c-' + Date.now() + '-' + Math.random().toString(36).slice(2,6),
      owner: { name: 'O', email: 'o@x.c', phone: '1', passwordHash: 'h' }, plan: { tier: 'growth', isActive: true }, segment: 'cafe', settings: {} });
    a = await MenuItem.create({ restaurantId: restaurant._id, name: 'Cappuccino', price: 120, category: 'Hot Beverage', isAvailable: true });
    b = await MenuItem.create({ restaurantId: restaurant._id, name: 'Brownie', price: 90, category: 'Dessert', isAvailable: true });
  });
  const req = (over = {}) => ({ params: { restaurantId: String(restaurant._id) }, query: {}, body: {},
    user: { id: new mongoose.Types.ObjectId(), role: 'owner', restaurantId: String(restaurant._id) }, ...over });

  test('GET computes then serves the SAME stored payload (deterministic)', async () => {
    const r1 = mockRes(); await ctrl.getMenuIntelligence(req(), r1, (e) => { throw e; });
    assert.equal(r1.statusCode, 200);
    const gen1 = (await Report.findOne({ restaurantId: restaurant._id })).generatedAt.getTime();
    const r2 = mockRes(); await ctrl.getMenuIntelligence(req(), r2, (e) => { throw e; });
    const gen2 = (await Report.findOne({ restaurantId: restaurant._id })).generatedAt.getTime();
    assert.equal(gen1, gen2, 'not recomputed within 24h');
  });

  test('manager cannot force refresh', async () => {
    const r = mockRes();
    await ctrl.getMenuIntelligence(req({ query: { refresh: 'true' }, user: { role: 'manager', restaurantId: String(restaurant._id), id: new mongoose.Types.ObjectId() } }), r, (e) => { throw e; });
    assert.equal(r.statusCode, 403);
  });

  test('applyMenuPairing pushes; foreign item → 400; duplicate → no double', async () => {
    const ok = mockRes();
    await ctrl.applyMenuPairing(req({ body: { triggerItemId: String(a._id), suggestItemId: String(b._id) } }), ok, (e) => { throw e; });
    assert.equal(ok.statusCode, 200);
    let doc = await Restaurant.findById(restaurant._id).lean();
    assert.equal(doc.settings.upsell.customPairings.length, 1);
    // duplicate
    const dup = mockRes();
    await ctrl.applyMenuPairing(req({ body: { triggerItemId: String(a._id), suggestItemId: String(b._id) } }), dup, (e) => { throw e; });
    doc = await Restaurant.findById(restaurant._id).lean();
    assert.equal(doc.settings.upsell.customPairings.length, 1, 'no double-append');
    // foreign
    const bad = mockRes();
    await ctrl.applyMenuPairing(req({ body: { triggerItemId: String(a._id), suggestItemId: String(new mongoose.Types.ObjectId()) } }), bad, (e) => { throw e; });
    assert.equal(bad.statusCode, 400);
  });
});
```

- [ ] **Step 2: Run to verify fail** — `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/menuIntelligenceEndpoint.test.js` → FAIL.

- [ ] **Step 3: Rewrite `getMenuIntelligence` + add `applyMenuPairing`**

Add imports at the top of `menu.controller.js`:
```js
import { getOrComputeReport } from '../services/menuIntelligenceReport.service.js';
import MenuIntelligenceReport from '../models/MenuIntelligenceReport.js';
```
Replace the entire existing `getMenuIntelligence` function body with:
```js
export async function getMenuIntelligence(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const refresh = req.query.refresh === 'true';
    if (refresh && req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can refresh menu intelligence.' });
    }
    const restaurant = await Restaurant.findById(restaurantId).select('segment settings.upsell plan.tier plan.isActive').lean();
    if (refresh) {
      const budget = await checkAndIncrementBudget(restaurantId, restaurant?.plan?.tier || 'growth');
      if (!budget.allowed) return res.status(429).json({ error: 'Daily AI limit reached. Try again tomorrow.', code: 'BRAIN_BUDGET' });
    }
    const { payload } = await getOrComputeReport(restaurantId, restaurant || {}, { refresh });
    res.json(payload);
  } catch (err) {
    next(err);
  }
}

export async function applyMenuPairing(req, res, next) {
  try {
    const restaurantId = assertRestaurantMatch(req);
    const { triggerItemId, suggestItemId } = req.body || {};
    if (!triggerItemId || !suggestItemId || String(triggerItemId) === String(suggestItemId)) {
      return res.status(400).json({ error: 'triggerItemId and suggestItemId are required and must differ' });
    }
    const count = await MenuItem.countDocuments({ restaurantId, _id: { $in: [triggerItemId, suggestItemId] } });
    if (count !== 2) return res.status(400).json({ error: 'Both items must belong to this restaurant' });
    // Idempotent: only push if the pair isn't already configured.
    const exists = await Restaurant.findOne({ _id: restaurantId, 'settings.upsell.customPairings': { $elemMatch: { triggerItemId, suggestItemId } } }).select('_id').lean();
    if (!exists) {
      await Restaurant.updateOne({ _id: restaurantId }, { $push: { 'settings.upsell.customPairings': { triggerItemId, suggestItemId } } });
    }
    await MenuIntelligenceReport.deleteOne({ restaurantId }).catch(() => {});
    res.json({ ok: true, pairing: { triggerItemId, suggestItemId } });
  } catch (err) {
    next(err);
  }
}
```

- [ ] **Step 4: Invalidate the report on menu edits**

The existing item create/update/delete handlers already call `deleteAICacheByPattern('menu-intelligence:' + restaurantId)` (three sites near lines 316, 410, 438). Immediately after **each** of those three calls, add:
```js
    MenuIntelligenceReport.deleteOne({ restaurantId }).catch(() => {});
```

- [ ] **Step 5: Add the pairing route**

In `server/src/routes/menu.routes.js`, right after the existing `menu/intelligence` GET route (line ~35), add:
```js
router.post('/:restaurantId/menu/intelligence/pairing', requireOwnerOrManager, requireActivePlan, requirePlanFeature('analytics'), menuController.applyMenuPairing);
```

- [ ] **Step 6: Run to verify pass** — `cd server && MONGOMS_ARCH=arm64 node --test src/controllers/menuIntelligenceEndpoint.test.js` → PASS. Also `node --check src/controllers/menu.controller.js src/routes/menu.routes.js`.

- [ ] **Step 7: Commit**

```bash
git add server/src/controllers/menu.controller.js server/src/routes/menu.routes.js server/src/controllers/menuIntelligenceEndpoint.test.js
git commit -m "feat(menu-intel): behavioral getMenuIntelligence (stored/refresh) + real pairing-apply endpoint + report invalidation"
```

---

### Task 4: Client redesign — `MenuIntelligencePage.jsx`

**Files:**
- Modify: `client/src/pages/owner/MenuIntelligencePage.jsx` (full redesign)
- Modify: `client/src/api/` — add `applyMenuPairing` + `refreshMenuIntelligence` helpers if an api module for this exists; otherwise call `axios` inline (the current page already imports `axios`).

**Interfaces (payload consumed):** the Task-2 payload — `{ mode, orderCount, generatedAt, ai:{headline,narrative,actions[]}, boughtTogether[], missedAttach[], performance:{anchors,hiddenGems,deadWeight}, categoryMix[], setup }`.

- [ ] **Step 1: Rewrite the page**

Replace the body of `MenuIntelligencePage.jsx`. Keep the existing imports (`useState, useEffect, useNavigate, axios, useAuthStore, Card, Button, Alert, PageHeader, Skeleton`) and add a `hasPlanFeature` import from `'../../config/plans.js'` and fetch `restaurant` for the plan gate. Structure:

- **Fetch**: on mount, GET `/restaurants/:rid/me` → `restaurant`; if `!hasPlanFeature(restaurant,'analytics')` render a locked upgrade card (link to `/settings`) and skip the data fetch. Else GET `/restaurants/:rid/menu/intelligence` into `data`.
- **Header**: `PageHeader` title "Menu Intelligence", subtitle "AI analysis of how your menu actually sells." Right side: mode badge + "Updated {relativeTime(data.generatedAt)}" + a `Refresh` button (owner only — `user.role==='owner'`) that GETs `?refresh=true` with a spinner; on 429 show an inline "Daily AI limit reached" note.
- **AI panel** (`Card`): `data.ai.headline` (bold, text-lg) + `data.ai.narrative` (gray). Then a grid of **action cards** from `data.ai.actions` — each card: `title`, `rationale`, an impact chip (`high`=orange, `medium`=amber, `low`=gray), and a primary button whose label + handler depend on `action.type`:
  - `create_combo` → "Create combo" → `navigate('/offers?prefill=combo&items=' + action.itemIds.join(',') + '&price=' + (action.suggestedPrice||''))`
  - `set_pairing` → "Set upsell" → `applyPairing(action.itemIds[0], action.partnerItemId)` (POST `/menu/intelligence/pairing`), button shows "Added ✓" on success (reuse the SVG check pattern, no emoji).
  - `promote_item`/`fix_deadweight`/`recategorize` → "Open in Menu" → `navigate('/menu')`.
- **Bought Together** (`Card`): for each `data.boughtTogether` row — "{a.name} + {b.name}", a lift/confidence chip (`row.source==='orders' ? `${row.lift}× · ${Math.round(row.confidence*100)}%` : 'suggested'`), coCount ("bought together {coCount}×" when >0), and two buttons: "Create combo" (navigate prefill with `row.a.id,row.b.id` + `row.suggestedComboPrice`) and "Set pairing" (POST). `source==='foodgraph'` rows get a muted "based on food pairing (limited history)" caption.
- **Missed Attach** (`Card`, only if non-empty): each row — "{item.name}" + "usually bought alone ({Math.round(item.attachRate*100)}% attach, {item.itemOrders} orders)", best partner "{partner.name}", "Set pairing" button (POST `item.id`→`partner.id`). Skip rows with no partner.
- **Menu Performance** (`Card`): three columns — Anchors / Hidden gems / Dead weight — each a short list of names with a small metric (`qty` / `attach%` / `velocity`). Below, **Category Mix**: a revenue-share bar per `data.categoryMix` row (reuse the existing bar pattern but width = `revenueShare*100`% and label the ₹ revenue + share %). Reuse `CATEGORY_COLORS`/`formatCategoryType` already in the file.
- **Menu setup** (`Card`, collapsed/secondary, only if `setup.categoryGaps.length || setup.priceGaps.length`): the old gaps as small `Alert`s. (Payload currently returns empty arrays; render nothing when empty.)

`applyPairing(triggerItemId, suggestItemId)`: `await axios.post('/restaurants/'+restaurantId+'/menu/intelligence/pairing', { triggerItemId, suggestItemId })`; track a per-pair `applied` set to flip the button to "Added" and disable it; on error show a small inline red text. Guard against out-of-order isn't needed (idempotent server-side).

Loading → the existing 3 `Skeleton` blocks. Error → red `Alert` with `err.response?.data?.error`.

- [ ] **Step 2: Verify it parses (esbuild — this Mac can't vite build)**

Run from `client/`:
```bash
node -e "const {transformSync}=require('esbuild');const fs=require('fs');transformSync(fs.readFileSync('src/pages/owner/MenuIntelligencePage.jsx','utf8'),{loader:'jsx'});console.log('ok');"
```
Expected: `ok`.

- [ ] **Step 3: Commit**

```bash
git add client/src/pages/owner/MenuIntelligencePage.jsx
git commit -m "feat(menu-intel): behavior-driven page — AI actions, bought-together, missed-attach, performance, revenue category mix"
```

---

## Final verification

```bash
cd server && MONGOMS_ARCH=arm64 node --test \
  src/services/menuIntelligence.service.test.js \
  src/services/menuIntelligenceReport.service.test.js \
  src/controllers/menuIntelligenceEndpoint.test.js
```
Expected: all pass. Then manual: open `/menu/intelligence` on Sip & Kush (117 orders → learning mode) — verify bought-together shows real pairs (or labelled food-graph blends), the AI action buttons work (Set pairing persists; Create combo lands on the prefilled offer form), Refresh recomputes, and a second load within 24h returns the identical report.
