# Server load test results

Load tests run with **autocannon** against the API (cluster mode, `npm run start:cluster`). Target: `GET /api/v1/health` (no auth, no rate limit).

## How to run

```bash
# Health (no auth)
npx autocannon -c 2000 -d 60 http://localhost:8000/api/v1/health

# Authenticated route (list orders)
LOAD_TEST_EMAIL=owner@example.com LOAD_TEST_PASSWORD=yourpass node load-test/run.js auth

# Order creation (post-scan)
LOAD_TEST_EMAIL=owner@example.com LOAD_TEST_PASSWORD=yourpass node load-test/run.js order
```

Use your server port if not 8000 (e.g. 5000).

---

## Health endpoint (`/api/v1/health`)

| Connections | Duration | Requests | Throughput (req/s) | Latency (p50 / p99) | Errors / timeouts |
|-------------|----------|----------|--------------------|----------------------|-------------------|
| 1,000       | 60s      | ~1.38M   | ~23k               | ~12 ms / ~23 ms     | 0                 |
| 2,000       | 60s      | ~1.43M   | ~49k               | ~79 ms / ~165 ms    | 0                 |
| 10,000      | 60s      | ~90k–532k | low–21k (unstable) | 1.5–3 s / 9–25 s    | 34k–67k (8k–19k timeouts) |

**Summary**

- **1k–2k connections:** Stable, no errors, sub-200 ms latency. Safe operating range for this setup.
- **10k connections:** Server overloaded; high latency, timeouts, and errors. Use as stress limit, not target.

---

## Environment

- Cluster mode (Node `cluster.js`), multiple workers.
- Health route defined before CORS/rate-limit so load balancers and tools always get 200.

*Last updated from autocannon runs on the API server.*
