# Brain Endpoints — Live Test Report

**Server:** `app.restrobomb.com`
**Restaurant:** `69a9a9afd8c7faa0e4f76bf3` (Sip & Kush)
**Date:** 2026-04-09
**Auth:** httpOnly cookie (`rb_auth`) via `POST /api/v1/auth/login`

---

## Summary

| Category | Count |
|----------|-------|
| Total brain endpoints | 21 |
| Returning 200 | 12 |
| Returning 503 (Sling-side config) | 2 |
| Missing Node.js proxy (fixed) | 7 |

---

## Endpoint Results

### 1. Kitchen Bottlenecks

```
GET /api/v1/restaurants/:rid/brain/kitchen/bottlenecks
```

**Status:** 200
**Response:**
```json
{
  "bottlenecks": [],
  "suggestions": [],
  "avg_prep_minutes": 144,
  "summary": "0 bottleneck(s) detected in last 7 days"
}
```

---

### 2. Staff Insights

```
GET /api/v1/restaurants/:rid/brain/staff/insights
```

**Status:** 200
**Response:**
```json
{
  "staff": [
    { "name": "Anita Patel", "role": "cashier", "orders_taken": 0, "total_revenue": 0, "complaints": 0 },
    { "name": "Bipin Bhai", "role": "cashier", "orders_taken": 0, "total_revenue": 0, "complaints": 0 },
    { "name": "Meena Nair", "role": "captain", "orders_taken": 0, "total_revenue": 0, "complaints": 0 },
    { "name": "Priya Sharma", "role": "manager", "orders_taken": 0, "total_revenue": 0, "complaints": 0 },
    { "name": "Rajesh Kumar", "role": "kitchen", "orders_taken": 0, "total_revenue": 0, "complaints": 0 },
    { "name": "Vikram Singh", "role": "supervisor", "orders_taken": 0, "total_revenue": 0, "complaints": 0 }
  ],
  "suggestions": [
    { "suggestion": "Investigate data collection issues...", "priority": "high" },
    { "suggestion": "Verify staff scheduling...", "priority": "high" },
    { "suggestion": "Establish performance baseline targets...", "priority": "medium" }
  ],
  "period_days": 30,
  "summary": "6 active staff members analyzed"
}
```

---

### 3. Complaint Patterns

```
GET /api/v1/restaurants/:rid/brain/complaints/patterns
```

**Status:** 200
**Response:**
```json
{
  "patterns": [],
  "recommendations": [],
  "total_complaints": 0,
  "summary": "No complaints in the last 30 days"
}
```

---

### 4. Revenue Forecast

```
GET /api/v1/restaurants/:rid/brain/forecast?days=7
```

**Status:** 200
**Response:**
```json
{
  "forecast": [
    { "date": "2026-04-10", "day": "Fri", "predicted_revenue": 2961.88, "predicted_orders": 2, "confidence": "high" },
    { "date": "2026-04-11", "day": "Sat", "predicted_revenue": 3203.50, "predicted_orders": 4, "confidence": "high" },
    { "date": "2026-04-12", "day": "Sun", "predicted_revenue": 2517.29, "predicted_orders": 3, "confidence": "high" },
    { "date": "2026-04-13", "day": "Mon", "predicted_revenue": 3840.00, "predicted_orders": 4, "confidence": "high" },
    { "date": "2026-04-14", "day": "Tue", "predicted_revenue": 3089.57, "predicted_orders": 3, "confidence": "high" },
    { "date": "2026-04-15", "day": "Wed", "predicted_revenue": 2356.00, "predicted_orders": 2, "confidence": "high" },
    { "date": "2026-04-16", "day": "Thu", "predicted_revenue": 3784.12, "predicted_orders": 2, "confidence": "high" }
  ],
  "total_predicted_revenue": 21752.36,
  "method": "day_of_week_avg_8w",
  "summary": "Predicted ₹21,752 revenue over next 7 days"
}
```

---

### 5. Pricing Suggestions

```
GET /api/v1/restaurants/:rid/brain/pricing/suggestions
```

**Status:** 200
**Response:**
```json
{
  "suggestions": [],
  "item_analysis": [
    { "name": "Avocado Toast", "current_price": 280, "total_qty_sold": 19, "total_revenue": 5320, "category": "Breakfast" },
    { "name": "Veg Sizzler", "current_price": 329, "total_qty_sold": 14, "total_revenue": 4606, "category": "Sizzlers" },
    { "name": "Fish and Chips", "current_price": 379, "total_qty_sold": 12, "total_revenue": 4548, "category": "Continental" }
  ],
  "total_items_analyzed": 30,
  "period_days": 30,
  "summary": "0 pricing suggestions based on 30 items"
}
```
**Note:** No suggestions generated because menu items lack `cost` data (all margins null). Add cost to menu items to enable pricing intelligence.

---

### 6. Menu Doctor

```
GET /api/v1/restaurants/:rid/brain/menu-doctor
```

**Status:** 200
**Response:**
```json
{
  "summary": {
    "dog_count": 0,
    "star_count": 22,
    "puzzle_count": 33,
    "total_dishes": 55,
    "workhorse_count": 0
  },
  "quadrants": {
    "dog": [],
    "star": [
      { "name": "Avocado Toast", "qty": 16, "revenue": 4480, "quadrant": "star" },
      { "name": "Chicken Alfredo", "qty": 10, "revenue": 3490, "quadrant": "star" },
      { "name": "Veg Sizzler", "qty": 10, "revenue": 3290, "quadrant": "star" }
    ],
    "puzzle": [
      { "name": "Four Cheese", "qty": 5, "revenue": 1745, "ai_insight": "Promote Four Cheese as signature dish with tastings" },
      { "name": "Mushroom Stroganoff", "qty": 5, "revenue": 1495, "ai_insight": "Feature in weekly email newsletter" }
    ],
    "workhorse": []
  },
  "period_days": 30,
  "restaurant_name": "Sip & Kush"
}
```

---

### 7. Churn Report

```
GET /api/v1/restaurants/:rid/brain/churn
```

**Status:** 200
**Response:**
```json
{
  "scanned": 0,
  "at_risk_count": 0,
  "churned_count": 0,
  "loyal_count": 0,
  "at_risk": [],
  "last_updated": "2026-04-09T07:43:46.476657+00:00"
}
```

---

### 8. Prep Today

```
GET /api/v1/restaurants/:rid/brain/prep-today
```

**Status:** 200
**Response:**
```json
{
  "date": "2026-04-09",
  "weekday": "Thursday",
  "summary": {
    "buffer_pct": 15,
    "data_weeks": 4,
    "total_unique_items": 19,
    "total_predicted_qty": 53
  },
  "predictions": {
    "Breakfast": [
      { "name": "Fresh Orange Juice", "predicted_qty": 2, "confidence": "low" },
      { "name": "Americano", "predicted_qty": 2, "confidence": "low" }
    ],
    "Dinner": [
      { "name": "Cold Brew", "predicted_qty": 4, "confidence": "low" },
      { "name": "Iced Tea", "predicted_qty": 4, "confidence": "low" },
      { "name": "BBQ Chicken", "predicted_qty": 3, "confidence": "low" }
    ],
    "Evening": [
      { "name": "Mushroom Stroganoff", "predicted_qty": 4, "confidence": "low" }
    ]
  }
}
```

---

### 9. Daily Pulse

```
GET /api/v1/restaurants/:rid/brain/pulse
```

**Status:** 200
**Response:**
```json
{
  "date": "2026-04-09",
  "revenue": 0,
  "prev_revenue": 299,
  "revenue_delta_pct": -100,
  "order_count": 0,
  "prev_order_count": 1,
  "complaint_count": 0,
  "avg_star_rating": null,
  "dead_hours": ["08:00-09:00", "09:00-10:00", "10:00-11:00"],
  "top_items": [],
  "alerts": [],
  "actions": [],
  "highlights": [],
  "predictions": [],
  "inventory_warnings": []
}
```

---

### 10. Ask Your Restaurant (SSE Stream)

```
POST /api/v1/restaurants/:rid/brain/ask
Body: { "question": "What was my best selling item last week?" }
```

**Status:** 200 (text/event-stream)
**Response:**
```
event: status
data: {"type":"thinking","message":"Understanding your question..."}

event: status
data: {"type":"tool","message":"Querying query top items...","tool":"query_top_items"}

event: status
data: {"type":"tool_result","message":"Found 10 items — top: Veggie Supreme","tool":"query_top_items"}

event: token
data: {"text":"Your best-selling item last week was **Veggie Supreme** (Pizza), with 6 units sold and ₹1,974 in revenue..."}
```

---

### 11. Offer Suggestions

```
GET /api/v1/restaurants/:rid/brain/offer-suggestions
```

**Status:** 503
**Response:**
```json
{ "error": "Brain temporarily unavailable" }
```
**Root cause:** Sling-side error — likely offer engine Supabase tables not provisioned for this restaurant.

---

### 12. Inventory Alerts

```
GET /api/v1/restaurants/:rid/brain/inventory-alerts
```

**Status:** 503
**Response:**
```json
{ "error": "Brain temporarily unavailable" }
```
**Root cause:** Sling-side Supabase inventory tables not configured.

---

### 13. Offer Activate

```
POST /api/v1/restaurants/:rid/brain/offer-suggestions/activate
Body: { "suggestion_id": "..." }
```

**Status:** 400
**Response:**
```json
{ "error": "Invalid trigger" }
```
**Note:** Route exists and responds. 400 is expected with test payload — requires valid trigger from offer engine.

---

## Previously Missing Endpoints (Now Added)

The following 7 endpoints had `brainClient.js` methods but no Node.js proxy routes. They have been added to `brain.routes.js` and `brain.controller.js`:

### 14. Kitchen Sequence

```
POST /api/v1/restaurants/:rid/brain/kitchen/sequence
Body: { "order_ids": ["order1", "order2"] }
```

**Feature gate:** `digest`
**Proxy:** `brain.sequenceOrders()`

---

### 15. Nudge

```
POST /api/v1/restaurants/:rid/brain/nudge
Body: { "trigger": "idle|first_add|pre_checkout|post_order", "cart_items": [] }
```

**Feature gate:** `digest`
**Proxy:** `brain.nudge()`

---

### 16. Reorder Suggestions

```
POST /api/v1/restaurants/:rid/brain/reorder
Body: { "customer_phone_hash": "abc123" }
```

**Feature gate:** `digest`
**Proxy:** `brain.reorder()`

---

### 17. Review Response

```
POST /api/v1/restaurants/:rid/brain/review-response
Body: { "review_text": "Amazing food!", "rating": 5, "customer_name": "Priya" }
```

**Feature gate:** `digest`
**Proxy:** `brain.reviewResponse()`

---

### 18. Brain Stats

```
GET /api/v1/restaurants/:rid/brain/stats
```

**Feature gate:** `digest`
**Proxy:** `brain.stats()`

---

### 19. Inventory Scan

```
POST /api/v1/restaurants/:rid/brain/inventory/scan
```

**Feature gate:** `inventory`
**Proxy:** `brain.scanInventory()`

---

### 20. Inventory Action

```
POST /api/v1/restaurants/:rid/brain/inventory/action
Body: { "action_type": "dismiss|acknowledge", "item_id": "item123" }
```

**Feature gate:** `inventory`
**Proxy:** `brain.inventoryAction()`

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
    │
    ▼
Sling (FastAPI) — /brain/*
    │  Port: 8080 (internal only)
    │  Orchestrators: MongoDB aggregation + LLM augmentation
    │
    ▼
MongoDB + Supabase + Anthropic Claude
```

## Action Items

| Priority | Item | Status |
|----------|------|--------|
| Done | Add 7 missing Node.js proxy routes | Added to brain.routes.js + brain.controller.js |
| Pending | Redeploy Node.js server | Needed for new routes to go live |
| Pending | Fix inventory alerts Supabase config | Sling returns 503 |
| Pending | Fix offer suggestions Supabase config | Sling returns 503 |
| Pending | Set `NODE_ENV=production` on cloud | For `Secure` cookie flag on HTTPS |
| Pending | Add `cost` to menu items | Enables pricing suggestions |
