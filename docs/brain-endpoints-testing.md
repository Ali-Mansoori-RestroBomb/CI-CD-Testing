# Brain Endpoints — Manual Testing Guide

All endpoints hit the Node.js server (`/api/v1/...`), which proxies to the Sling FastAPI brain microservice internally.

## Auth Setup

With httpOnly cookies, you need to login first and capture the cookie. All subsequent requests use `-b cookies.txt`.

```bash
# Set your server URL
API=https://your-server.com/api/v1
# or for local
API=http://localhost:5000/api/v1

# Login as owner — saves cookie to cookies.txt
curl -s -c cookies.txt -X POST "$API/auth/login" \
  -H "Content-Type: application/json" \
  -d '{"email":"owner@example.com","password":"yourpassword"}' | jq .

# Grab restaurantId from the response
RID=<your-restaurant-id>
```

---

## Owner Brain Endpoints (authenticated via cookie)

### Daily Pulse
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/pulse" | jq .
```
**Plan gate:** `digest`

### Prep Today (AI prep sheet)
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/prep-today" | jq .
```
**Plan gate:** `inventory`

### Kitchen Bottlenecks
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/kitchen/bottlenecks" | jq .
```
**Plan gate:** `digest`

### Menu Doctor
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/menu-doctor" | jq .
```
**Plan gate:** `menuMatrix` | **Role:** owner only

### Offer Suggestions
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/offer-suggestions" | jq .
```
**Plan gate:** `deadHourOffers`

### Activate an Offer Suggestion
```bash
curl -s -b cookies.txt -X POST "$API/restaurants/$RID/brain/offer-suggestions/activate" \
  -H "Content-Type: application/json" \
  -d '{"suggestionIndex":0}' | jq .
```
**Plan gate:** `deadHourOffers`

### Churn Report
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/churn" | jq .
```
**Plan gate:** `repeatCustomer`

### Revenue Forecast
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/forecast?days=7" | jq .
```
**Plan gate:** `digest`

### Staff Insights
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/staff/insights" | jq .
```
**Plan gate:** `digest`

### Complaint Patterns
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/complaints/patterns" | jq .
```
**Plan gate:** `digest`

### Pricing Suggestions
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/pricing/suggestions" | jq .
```
**Plan gate:** `menuMatrix`

### Inventory Alerts
```bash
curl -s -b cookies.txt "$API/restaurants/$RID/brain/inventory-alerts" | jq .
```
**Plan gate:** `inventory`

### Ask (SSE streaming)
```bash
curl -s -b cookies.txt -N -X POST "$API/restaurants/$RID/brain/ask" \
  -H "Content-Type: application/json" \
  -d '{"question":"What was my best selling item last week?"}'
```
**Plan gate:** `brainAsk` | Returns Server-Sent Events (SSE stream), not JSON.

### Confirm Ask Action
```bash
curl -s -b cookies.txt -X POST "$API/restaurants/$RID/brain/ask/confirm" \
  -H "Content-Type: application/json" \
  -d '{"actionId":"<action-id-from-ask-response>"}' | jq .
```
**Plan gate:** `brainAsk`

---

## Brain Internal Endpoints (Sling → Node.js callbacks)

These are called by the Sling FastAPI microservice, not by users. Auth via `X-Brain-Secret` header.

```bash
SECRET=<your-BRAIN_INTERNAL_SECRET-env-value>

# Patch menu item availability
curl -s -X PATCH "$API/../internal/restaurants/$RID/menu-items/<itemId>/availability" \
  -H "X-Brain-Secret: $SECRET" \
  -H "Content-Type: application/json" \
  -d '{"available":false}'

# Patch menu item price
curl -s -X PATCH "$API/../internal/restaurants/$RID/menu-items/<itemId>/price" \
  -H "X-Brain-Secret: $SECRET" \
  -H "Content-Type: application/json" \
  -d '{"price":299}'

# Create announcement
curl -s -X POST "$API/../internal/restaurants/$RID/announcements" \
  -H "X-Brain-Secret: $SECRET" \
  -H "Content-Type: application/json" \
  -d '{"message":"Happy hour 4-6 PM!","expiresAt":"2026-04-10T18:00:00Z"}'

# Auto-create offer
curl -s -X POST "$API/../internal/restaurants/$RID/offers/auto-create" \
  -H "X-Brain-Secret: $SECRET" \
  -H "Content-Type: application/json" \
  -d '{"title":"20% off","discountType":"percentage","discountValue":20,"expiresAt":"2026-04-10T23:59:59Z"}'
```

---

## Cron-Triggered Brain Flows

These are not HTTP endpoints you call — they run on schedule via `cron.service.js`. To test them manually, trigger via the Sling brain directly or restart the server at the right time.

| Schedule | What | Brain method |
|----------|------|-------------|
| 6:00 AM IST daily | Generate daily pulse for all restaurants | `brain.generatePulse()` |
| 7:00 AM IST daily | WhatsApp pulse summary to owners | `brain.pulse()` → WhatsApp |
| Every hour at :05 | Dead hour offer check | `brain.checkDeadHour()` |
| Sunday 2:00 AM IST | Churn scan for all restaurants | `brain.churnScan()` |
| 4:00 AM IST daily | Prep prediction generation | `brain.generatePrepPrediction()` |
| 5:00 AM IST daily | WhatsApp prep sheet to owners | `brain.getPrepPrediction()` → WhatsApp |
| Every 4 hours | Inventory scan | `brain.scanInventory()` |

---

## Superadmin System Health

```bash
# Login as superadmin
curl -s -c cookies.txt -X POST "$API/auth/superadmin/login" \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"yourpassword"}' | jq .

# Get system health
curl -s -b cookies.txt "$API/superadmin/system-health" | jq .
```

---

## Quick Health Check (Sling brain directly)

If you have access to the Sling service (usually `localhost:8080`):

```bash
curl -s http://localhost:8080/brain/health | jq .
```

---

## Notes

- All owner endpoints require `owner` or `manager` role (except Menu Doctor which is owner-only)
- Plan gates mean the restaurant must have that feature in its plan tier
- If brain (Sling) is down, endpoints return fallback data or a 503 error
- Cookie expires in 7 days (owner/staff) or 8 hours (superadmin)
- The `-N` flag on the Ask endpoint disables curl buffering for SSE streaming
