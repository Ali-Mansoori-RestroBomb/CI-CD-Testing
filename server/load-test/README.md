# Load testing authenticated and order routes

Run the API (single or cluster), then use these scripts to load test:

1. **Authenticated route** (e.g. list orders as kitchen/owner)
2. **Order creation** (post–scan: place order with table token + menu items)

## Env (set in shell or `.env` in `server/`)

- `API_BASE_URL` — e.g. `http://localhost:8000` (default if unset)
- `LOAD_TEST_EMAIL` — owner or staff email for login
- `LOAD_TEST_PASSWORD` — password
- Optional for order test: `RESTAURANT_ID`, `TABLE_TOKEN`, `MENU_ITEM_ID` (script can fetch these if not set)

## 1. Authenticated route (e.g. list orders)

Gets a JWT by logging in, then hammers `GET /api/v1/restaurants/:restaurantId/orders` with that token.

```bash
cd server
export LOAD_TEST_EMAIL=your-owner@example.com
export LOAD_TEST_PASSWORD=your-password
export API_BASE_URL=http://localhost:8000   # optional
node load-test/run.js auth
```

Optional: `CONNECTIONS=50 DURATION=30 node load-test/run.js auth` (default 50 connections, 30s).

## 2. Order creation (post–scan flow)

Gets a JWT, then (if not set) fetches `restaurantId`, one table’s `qrToken`, and one menu item `_id`. Then runs load test against `POST /api/v1/orders` with that payload (same order body every time).

```bash
cd server
export LOAD_TEST_EMAIL=your-owner@example.com
export LOAD_TEST_PASSWORD=your-password
export API_BASE_URL=http://localhost:8000
node load-test/run.js order
```

Optional: `CONNECTIONS=20 DURATION=20 node load-test/run.js order` (order creation is heavier; start with lower concurrency).

## CORS

If the API returns 403, the load test sends `Origin: http://localhost:5173` so the server’s allowed origins accept the request. Health is exempt; other routes still use CORS.
