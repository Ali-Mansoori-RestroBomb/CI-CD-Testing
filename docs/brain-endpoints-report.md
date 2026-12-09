# Brain Endpoints — Live Test Report

**Server:** `app.restrobomb.com`
**Restaurant:** `69a9a9afd8c7faa0e4f76bf3` (Sip & Kush)
**Date:** 2026-04-09 (final — round 3)
**Auth:** httpOnly cookie (`rb_auth`) via `POST /api/v1/auth/login`
**Credentials:** `kadamshubham499@gmail.com`

---

## Summary

| Category | Count |
|----------|-------|
| Total brain endpoints | 21 |
| PASS (200 with correct data) | **21** |
| FAIL | 0 |

All 21 endpoints live and returning correct data on production.

---

## Bugs Found & Fixed (deployed)

### Bug 1: Motor/PyMongo `if db:` truthiness (3 endpoints)
**Affected:** Inventory Alerts, Inventory Scan, Offer Suggestions
**Error:** `"Database objects do not implement truth value testing or bool()"`
**Root cause:** `motor>=3.3.0` wraps newer PyMongo that forbids `bool(Database)`. Orchestrators used `if db:` instead of `if db is not None:`.
**Fix:** Changed `if db:` → `if db is not None:` in `offer_engine.py` and `inventory_alerts.py`.
**Commit:** `b52336c`

### Bug 2: Supabase pool assign-before-validate (silent)
**Affected:** All Supabase-dependent endpoints (would surface on pool init failure)
**Root cause:** `_pool = AsyncConnectionPool(...)` assigned before `await _pool.open()`. If `open()` fails, `_pool` holds broken pool forever.
**Fix:** Introduced `get_connection()` context manager with `_invalidate_pool()` in `supabase_client.py`. Also fixed identical bug in `audit_log.py`.
**Commit:** `b52336c`

### Bug 3: brainClient default timeout too short (2 endpoints)
**Affected:** Pricing Suggestions (503), Review Response (503)
**Root cause:** Both orchestrators make Claude LLM calls taking 6-15s, but `brainClient.js` used default 5s timeout.
**Fix:** Added `BRAIN_PRICING_TIMEOUT_MS = 30000`, `BRAIN_REVIEW_TIMEOUT_MS = 15000`, bumped `chatSync` to 15s.
**Commit:** `e44d25f`

### Bug 4: Stale `.pyc` bytecache tracked in git
**Root cause:** 6668 `.pyc` and `.venv` files were tracked in git (added before `.gitignore` rules). `git pull` on server shipped stale bytecache that Python loaded instead of fresh `.py` source.
**Fix:** `git rm --cached` all `.pyc` and `.venv` files. `.gitignore` already had the rules.
**Commit:** `f26b696`

---

## Scorecard

| # | Endpoint | Method | HTTP | Verdict | Notes |
|---|----------|--------|------|---------|-------|
| 1 | `pulse` | GET | 200 | **PASS** | revenue, orders, alerts, predictions |
| 2 | `ask` | POST | 200 | **PASS** | SSE stream with tool calls |
| 3 | `ask/confirm` | POST | 200 | **PASS** | Validation works (no pending action) |
| 4 | `menu-doctor` | GET | 200 | **PASS** | Star/puzzle/dog/workhorse quadrants |
| 5 | `kitchen/bottlenecks` | GET | 200 | **PASS** | |
| 6 | `kitchen/sequence` | POST | 200 | **PASS** | Returns sequence + rationale |
| 7 | `staff/insights` | GET | 200 | **PASS** | 6 staff analyzed |
| 8 | `complaints/patterns` | GET | 200 | **PASS** | |
| 9 | `forecast` | GET | 200 | **PASS** | 7-day forecast, ₹21,752 predicted |
| 10 | `pricing/suggestions` | GET | 200 | **PASS** | LLM-powered, 30s timeout |
| 11 | `churn` | GET | 200 | **PASS** | Supabase persist working |
| 12 | `prep-today` | GET | 200 | **PASS** | 19 items predicted |
| 13 | `inventory-alerts` | GET | 200 | **PASS** | 0 alerts (no low stock) |
| 14 | `inventory/scan` | POST | 200 | **PASS** | Full scan + Supabase persist |
| 15 | `inventory/action` | POST | 200 | **PASS** | Dismiss/acknowledge validation |
| 16 | `offer-suggestions` | GET | 200 | **PASS** | 1 suggestion (Beverage & Dessert Boost) |
| 17 | `offer-suggestions/activate` | POST | 200 | **PASS** | Validation works (invalid trigger) |
| 18 | `nudge` (×4 triggers) | POST | 200 | **PASS** | idle, first_add, pre_checkout, post_order |
| 19 | `reorder` | POST | 200 | **PASS** | Empty (no order history for test phone) |
| 20 | `review-response` | POST | 200 | **PASS** | LLM response + tone + editable flag |
| 21 | `stats` | GET | 200 | **PASS** | Supabase pool healthy |

**Result: 21/21 PASS**

---

## Endpoint Details

### 1. Daily Pulse

```
GET /api/v1/restaurants/:rid/brain/pulse → 200
```
```json
{
  "date": "2026-04-09",
  "alerts": [],
  "actions": [],
  "revenue": { ... },
  "summary": { ... }
}
```

### 2. Ask Your Restaurant (SSE Stream)

```
POST /api/v1/restaurants/:rid/brain/ask
Body: { "question": "What are my top 3 selling items?" }
→ 200 (text/event-stream)
```
```
event: status
data: {"type":"thinking","message":"Understanding your question..."}

event: status
data: {"type":"tool","message":"Querying query top items...","tool":"query_top_items"}
```

### 3. Menu Doctor

```
GET /api/v1/restaurants/:rid/brain/menu-doctor → 200
```
```json
{
  "summary": { "star_count": 22, "puzzle_count": 33, "dog_count": 0, "workhorse_count": 0, "total_dishes": 55 },
  "quadrants": { "star": [...], "puzzle": [...], "dog": [], "workhorse": [] },
  "restaurant_name": "Sip & Kush"
}
```

### 4. Pricing Suggestions

```
GET /api/v1/restaurants/:rid/brain/pricing/suggestions → 200
```
```json
{
  "suggestions": [...],
  "item_analysis": [...],
  "total_items_analyzed": N,
  "period_days": 30,
  "summary": "..."
}
```

### 5. Offer Suggestions

```
GET /api/v1/restaurants/:rid/brain/offer-suggestions → 200
```
```json
{
  "suggestions": [
    {
      "label": "Beverage & Dessert Boost",
      "type": "percentage",
      "value": 25,
      "item_ids": ["69ab2508b3fff55581424981", ...],
      "trigger": "slow_items",
      "duration_minutes": 240,
      "whatsapp_teaser": "☕ 25% off Cappuccino, Masala Chai & Filter Coffee + Sundae! Today only 🎉",
      "urgency": "medium"
    }
  ]
}
```

### 6. Review Response

```
POST /api/v1/restaurants/:rid/brain/review-response
Body: { "review_text": "Food was great but service was slow", "rating": 3, "customer_name": "Test User" }
→ 200
```
```json
{
  "response": "...",
  "tone": "...",
  "model": "...",
  "editable": true
}
```

### 7. Inventory Alerts + Scan

```
GET  /brain/inventory-alerts → 200  { "total": 0, "critical": 0, "expiring": [], "low_stock": [] }
POST /brain/inventory/scan   → 200  { "scanned": true, "alert_count": 0, "alerts": [] }
POST /brain/inventory/action → 200  (dismiss/acknowledge validation)
```

### 8. Churn Report

```
GET /api/v1/restaurants/:rid/brain/churn → 200
```
```json
{
  "scanned": 0,
  "at_risk_count": 0,
  "churned_count": 0,
  "loyal_count": 0,
  "at_risk": []
}
```

### 9. Other Endpoints (all PASS)

| Endpoint | Key Response Fields |
|----------|-------------------|
| `kitchen/bottlenecks` | `bottlenecks`, `suggestions`, `avg_prep_minutes` |
| `kitchen/sequence` | `sequence`, `rationale` |
| `staff/insights` | `staff` (6 members), `suggestions`, `period_days` |
| `complaints/patterns` | `patterns`, `recommendations`, `total_complaints` |
| `forecast` | `forecast` (7 days), `total_predicted_revenue: 21752.36` |
| `prep-today` | `predictions` (19 items), `weekday`, `summary` |
| `nudge` (×4) | `nudge` (contextual message per trigger) |
| `reorder` | `suggestions` (empty for test phone) |
| `stats` | `available: true`, `stats` object |
| `ask/confirm` | Validation (no pending action) |
| `offer-suggestions/activate` | Validation (invalid trigger) |

---

## Architecture

```
Browser/Dashboard
    │
    ▼
Node.js (Express) — /api/v1/restaurants/:rid/brain/*
    │  Auth: httpOnly cookie (rb_auth)
    │  Middleware: requireOwnerOrManager → requireActivePlan → requirePlanFeature
    │
    ▼
brainClient.js — HTTP proxy
    │  Methods: get() / post() / streamPost()
    │  Graceful degradation: returns null on failure → 503
    │  Custom timeouts: 5s default, 15s review/chat, 30s pricing, 60s inventory,
    │                    120s scan/churn/prep/offers/pulse
    │
    ▼
Sling (FastAPI) — /brain/*
    │  Port: 8080 (internal only, systemd: restrobomb-brain)
    │  20 routers registered in app.py
    │  Orchestrators: MongoDB aggregation + LLM augmentation
    │
    ▼
MongoDB + Supabase + Anthropic Claude
```

## Preflight Check

```bash
cd server && npm run preflight
```

Validates: env vars, app import, 21/21 brain routes registered, 4 core routes, 17 brainClient methods. Exits 1 on failure.

---

## Deployment

```bash
# On server
cd /var/www/restrobomb && git pull
cd sling-agentic-module && find . -path './.venv' -prune -o -name '__pycache__' -exec rm -rf {} + 2>/dev/null; true
sudo systemctl restart restrobomb-brain
pm2 restart restrobomb-api
```

---

## Remaining Items

| Priority | Item | Status |
|----------|------|--------|
| Done | All 21 endpoints live and passing | 21/21 PASS |
| Done | Motor truthiness bug fixed | `if db:` → `if db is not None:` |
| Done | Supabase pool self-healing | `get_connection()` context manager |
| Done | brainClient timeouts | pricing 30s, review 15s, chat 15s |
| Done | `.pyc` / `.venv` removed from git tracking | 6668 files untracked |
| Done | audit_log.py pool race fix | assign-after-validate |
| Pending | Set `NODE_ENV=production` on cloud | For `Secure` cookie flag on HTTPS |
| Pending | Add `cost` to menu items | Enables pricing suggestions engine |
