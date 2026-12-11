# Menu Intelligence — Behavioral (Buying-Pattern) Rebuild

**Date:** 2026-07-06
**Status:** Design approved (scope + model + caching), spec under review
**Area:** `server/src/services/menuIntelligence.service.js` (new), `server/src/services/cooccurrence.service.js` (extend), `server/src/controllers/menu.controller.js` (`getMenuIntelligence` rewrite + new actions), `server/src/models/MenuIntelligenceReport.js` (new), `client/src/pages/owner/MenuIntelligencePage.jsx` (redesign)

## Problem

The Menu Intelligence page (`/menu/intelligence`) is labelled "AI-powered … co-occurrence data … blended with food graph" but is actually **menu-structure statistics**, not buying behavior:
- **Category Balance** counts *menu items* per category, not sales.
- **Pairing Opportunities** come from a static category rulebook (`UNIVERSAL_PAIRINGS`), not real baskets.
- **Combo Suggestions** are food-graph pairs at a flat 15% off.
- **Category/Price gaps** are hardcoded thresholds.
- The only real AI (one Haiku call) is fed *only these heuristic aggregates*, so it narrates stats.

Meanwhile a real basket engine already exists — `cooccurrence.service.js` computes item-pair support + confidence from 30 days of orders (nightly cron) and powers Counter Upsell — but this page ignores it. The "apply pairing" button is also broken (it PATCHes a flat dotted key that `patchMe` silently drops).

## Goal

Rebuild the engine so **every section is derived from real order behavior** (baskets, attach rates, velocity, association strength), let **Claude Sonnet** reason over those *behavioral signals* (not the stats) to produce a prioritized action list, and wire each recommendation to a real one-click action. The full report is **computed once per 24h, persisted in Mongo, and served deterministically** until the next refresh (manual refresh available to owners).

## Scope (locked = "Core rebuild")

In: bought-together (support/confidence/lift), missed-attach upsell opportunities, real-data combo opportunities, behavior-based item performance (anchors / hidden gems / dead weight) + sales-weighted category mix, AI narrative + prioritized actions, and wiring the actions (create combo, set pairing). Fix the broken pairing write.

Out (v1, may follow later): daypart/time-of-day patterns, trend (rising/declining) detection, price-elasticity modelling.

## Behavioral metrics (exact definitions)

One pass over 30-day orders (`status ∈ {served,delivered}`, non-internal). For each order, `basket = distinct menuItemIds`. Let `N = totalOrders`.
- `itemOrders[i]` = orders containing item i; `qty[i]` = units sold; `revenue[i]` = Σ price×qty; `soloOrders[i]` = orders whose basket was exactly `{i}`.
- `pairOrders[i,j]` = orders containing both i and j.
- **support(i,j)** = `pairOrders / N`
- **confidence(i→j)** = `pairOrders / itemOrders[i]`
- **lift(i,j)** = `(pairOrders × N) / (itemOrders[i] × itemOrders[j])` — >1 = positive association (bought together more than chance).
- **attachRate(i)** = `(itemOrders[i] − soloOrders[i]) / itemOrders[i]` — how often i is part of a multi-item basket.
- **velocity(i)** = `qty[i] / 30` per day.
- **category revenue share** = Σ revenue grouped by `detectCategoryType(item)`.

Noise guards: only surface a pair when `pairOrders ≥ MIN_PAIR = 3`; compute lift only when both `itemOrders ≥ 2`. When co-occurrence is thin (`mode = learning`, few qualifying pairs), **blend** with `getFoodGraphPairings` and label those rows "based on food pairing (limited order history)" — honest provenance, never presented as observed behavior.

### Derived surfaces

- **Bought Together**: top pairs by lift (tie-break support), each `{a, b, coCount, confidenceAtoB, lift, alreadyCombo:bool, suggestedComboPrice}`. `suggestedComboPrice` = `round((priceA+priceB) × (1 − d))` where `d` scales with strength (higher lift → smaller discount needed; clamp 8–18%).
- **Missed Attach**: items with `itemOrders ≥ P75(itemOrders)` AND `attachRate < 0.35`, sorted by `itemOrders × (0.35 − attachRate)` (traffic × solo-ness). Each carries its best behavioral partner (highest lift) or a food-graph fallback.
- **Item performance**: `anchor` (top-quartile qty), `hidden_gem` (below-median qty but attachRate ≥ 0.5 and appears in ≥1 high-lift pair), `dead_weight` (bottom-quartile velocity AND attachRate < 0.2). Everything else `steady`.
- **Category mix**: `[{ categoryType, revenue, revenueShare, itemCount }]` sorted by revenue.

## Architecture

Stay in Node (reuses the existing basket engine + the page's wiring; no Python round-trip).

### New service — `server/src/services/menuIntelligence.service.js`
```
computeBasketStats(restaurantId) -> {
  N, mode, generatedAt,
  items: Map<id,{qty,revenue,itemOrders,soloOrders,attachRate,velocity,categoryType,name,price}>,
  pairs: [{a,b,coCount,confA,confB,lift}],   // filtered by MIN_PAIR, sorted by lift
}
buildBehavioralReport(restaurantId, restaurant) -> full report payload (below), sans aiSummary
```
Reuses/extends `cooccurrence.service.js`: add `lift` + `soloOrders` to the pass. Keep its 24h in-memory cache for the upsell path; the persisted report (below) is the durable store for this page.

### AI layer (Sonnet, `AI_MODELS.smart`)
Input = the behavioral signals only (top-lift pairs, missed-attach list, dead weight, category revenue mix, mode/N). One `client.messages.create` call, budget-gated via `checkAndIncrementBudget`. Returns strict JSON:
```json
{ "headline": "one line",
  "narrative": "2-3 sentences grounded in the numbers",
  "actions": [ { "type": "create_combo|set_pairing|promote_item|fix_deadweight|recategorize",
                 "title": "...", "rationale": "...",
                 "itemIds": ["..."], "partnerItemId": "...|null",
                 "suggestedPrice": 0, "impact": "high|medium|low" } ] }
```
Validation: parse the JSON (regex-strip fences like `menu_doctor`), drop any action whose `itemIds`/`partnerItemId` don't resolve to real menu items (anti-hallucination), cap to 6 actions. If the LLM call fails or budget is exhausted, `aiSummary`/`actions` fall back to a deterministic templated headline + the top behavioral actions computed in code (so the page is useful without AI).

### Persistence — `server/src/models/MenuIntelligenceReport.js` (new)
`{ restaurantId (unique index), generatedAt, dataThrough, mode, orderCount, model, payload (Mixed) }`. `getMenuIntelligence` returns the stored `payload` when `generatedAt` is < 24h old (deterministic within the day, survives restarts). Otherwise it recomputes, calls the LLM, upserts, and returns. `?refresh=true` (owner only, budget-gated) forces recompute. On any menu edit (create/update/delete item) the existing `deleteAICacheByPattern('menu-intelligence:'+rid)` is replaced/augmented by stamping the stored report stale (so the next view recomputes) — cheap `updateOne({restaurantId},{generatedAt:0})` style invalidation, or just delete the doc.

### Report payload shape (returned to client)
```json
{ "mode":"day1|learning|full", "orderCount":N, "generatedAt":"ISO", "dataThrough":"ISO",
  "ai": { "headline":"", "narrative":"", "actions":[...] },
  "boughtTogether":[{a:{id,name,price}, b:{id,name,price}, coCount, confidence, lift, alreadyCombo, suggestedComboPrice, source:"orders|foodgraph"}],
  "missedAttach":[{item:{id,name,price,itemOrders,attachRate}, partner:{id,name,price}, source}],
  "performance":{ "anchors":[...], "hiddenGems":[...], "deadWeight":[...] },
  "categoryMix":[{categoryType,revenue,revenueShare,itemCount}],
  "setup":{ "categoryGaps":[...], "priceGaps":[...] }   // demoted from hero to a small "menu setup" note
}
```

### Endpoints (`menu.routes.js`, all `requireOwnerOrManager` + `requireActivePlan` + `requirePlanFeature('analytics')`)
- `GET  /:restaurantId/menu/intelligence` — stored-or-compute (above). `?refresh=true` → owner-only recompute (returns 403 for manager on refresh; plain GET allowed for both).
- `POST /:restaurantId/menu/intelligence/pairing` — body `{ triggerItemId, suggestItemId }`; validates both belong to the restaurant, atomically `$push`es to `settings.upsell.customPairings` (dedup on the pair). **This replaces the broken client PATCH.** Returns the updated pairing.
- Create-combo action reuses the existing client route `/offers?prefill=combo&items=<ids>&price=<n>` (OffersPage already reads these params) — no new endpoint.

## Client redesign — `MenuIntelligencePage.jsx`

Sections top-to-bottom:
1. **Header**: title, mode badge, "Updated {relative} · Refresh" (refresh calls `?refresh=true`, owner only, shows spinner; 24h-fresh views never recompute).
2. **AI panel**: `ai.headline` (bold) + `ai.narrative`, then **prioritized action cards** — each `ai.actions[i]` renders a card with title, rationale, an impact chip, and a one-click button dispatched by `type` (create_combo → navigate to prefill; set_pairing → POST pairing; promote_item/fix_deadweight/recategorize → navigate to the relevant page e.g. `/menu?item=<id>`).
3. **Bought Together**: table/cards — pair, lift & confidence ("3.1× · 62%"), coCount, and Create-combo / Set-pairing actions. `source:"foodgraph"` rows get a subtle "suggested" tag.
4. **Missed Attach (upsell upside)**: item + attach%, its best partner, "Set pairing" button.
5. **Menu Performance**: three compact lists (Anchors / Hidden gems / Dead weight) + a sales-weighted **Category Mix** bar (revenue share, replacing the item-count bar).
6. **Menu setup** (collapsed/secondary): the old category & price gaps, de-emphasized.

Plan-gating: add the client-side locked state (fetch `restaurant`, if `!hasPlanFeature(restaurant,'analytics')` show an upgrade prompt instead of fetching) — matching MenuDoctor/BrainPage, fixing the current inconsistency where a 403 shows only a generic red alert.

## Data flow
```
GET /menu/intelligence
  → stored report < 24h? → return payload (deterministic)          [no compute, no LLM]
  → else: computeBasketStats (1 order scan) → derive surfaces
          → Sonnet(behavioral signals) → validated actions (fallback templated on failure)
          → upsert MenuIntelligenceReport → return payload
Owner clicks "Set pairing"  → POST /menu/intelligence/pairing → $push customPairings
Owner clicks "Create combo" → navigate /offers?prefill=combo&items&price (existing flow)
Owner clicks "Refresh"      → GET ?refresh=true (budget-gated recompute)
Menu item edited            → stored report invalidated → next view recomputes
```

## Error handling
- LLM down / budget exhausted → deterministic templated `ai` block + top code-computed actions; page still renders fully. Never 500 on AI failure.
- No orders / `mode=day1` → behavioral sections show an "early days" note and lean on food-graph blends (labelled); category mix still works from menu.
- Pairing POST: 400 if either id invalid/foreign; idempotent if the pair already configured.

## Testing (server, `node --test`, `MONGOMS_ARCH=arm64`)
- `menuIntelligence.service`: lift/confidence/attach math on a hand-built order set (e.g. 3 baskets → known pair counts, solo counts, lift); missed-attach selection; combo-price discount scaling + clamp; food-graph blend only fires when co-occurrence is thin.
- `getMenuIntelligence`: first call computes + persists; second call within 24h returns the SAME stored payload without recompute (assert generatedAt unchanged, LLM not re-invoked via an injected client stub); `?refresh=true` recomputes; manager `?refresh=true` → 403.
- pairing endpoint: valid push appends one entry; foreign item → 400; duplicate → no double-append.
- LLM-failure path returns a valid report with the templated fallback `ai` block.
Client: esbuild-parse; manual walkthrough on Sip & Kush (117 orders, learning mode).

## Rollout
New model/collection (additive), no migration. No new env (reuses `ANTHROPIC_API_KEY`/`CLAUDE_MODEL_SMART`, `checkAndIncrementBudget`, Redis optional). Same plan gate (`analytics`). The nightly cooccurrence cron already runs; the persisted report is filled lazily on first view per restaurant. Behavior only changes for the Menu Intelligence page.
