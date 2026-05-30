# Restaurant Finder — Launch Runbook (grand launch, 3–6 June 2026)

Prepared 2026-05-30. Goal: survive a grand-launch traffic spike (planning for
**~1,000 req/min** with meal-time bursts) without melting down.

## TL;DR capacity

| Scenario | Result |
|---|---|
| Warm cache, single request | **~0.5s** |
| Cold (uncached), healthy Anthropic | ~2–4s (2 Haiku calls) |
| 40 concurrent, warm popular query | **3.1s wall, ~13 req/s, p50 2.2s** (1 worker) |
| Under Anthropic 429 spike | **degrades to rules parser, stays up** (no meltdown) |

One worker sustains ~**13 req/s** worst-case (every request writes a fresh
analytics row). **1k/min ≈ 17 req/s**, so run **≥2 workers** (4 recommended for
3–5× headroom on dinner-rush bursts).

## Production run command

Run Sling with multiple workers; gate the nightly cron to ONE process.

```bash
cd sling-agentic-module
# Worker pool that serves traffic (cron OFF so it isn't scheduled N times):
ENABLE_CRON=false uvicorn src.app:app --host 0.0.0.0 --port 8080 --workers 4

# Plus ONE separate process (or the first replica) that owns the cron:
ENABLE_CRON=true  uvicorn src.app:app --host 0.0.0.0 --port 8081 --workers 1
```
(Or behind gunicorn: `gunicorn src.app:app -k uvicorn.workers.UvicornWorker -w 4`.)

The Node API server scales independently — run it in cluster mode
(`npm run dev:cluster` pattern / multiple replicas). It's a thin proxy; it's not
the bottleneck.

## Env knobs (all have safe defaults)

| Var | Default | Purpose |
|---|---|---|
| `ENABLE_CRON` | `true` | Set `false` on all but one Sling process |
| `FINDER_LLM_MAX_RETRIES` | `0` | **Keep 0 for launch** — fail fast on 429 → rules fallback, no thread-pool meltdown |
| `FINDER_LLM_TIMEOUT` | `8` | Per-Haiku-call timeout (seconds) |
| `FINDER_FP_TTL` | `300` | First-party cache TTL (seconds); shared across requests |
| `RATE_LIMIT_FINDER_MAX` | `60` | Node per-IP /finder cap per minute |
| `FINDER_URL` | — | Set to the Finder PWA origin for prod CORS |

## Why it won't fall over (the resilience design)

- **Caching** — `understand()` (parse) and `explain()` (the "why" line) are cached;
  the bulk of launch traffic is repeated popular queries ("biryani in bandra"),
  which then make **0 LLM calls** and serve in ~0.5s.
- **Fail-fast** — `max_retries=0` means an Anthropic 429 raises instantly and the
  request degrades to the **deterministic rules parser** + rule-based explainer.
  Quality dips; uptime doesn't. (With retries on, the SDK sleeps on `retry-after`
  and saturates the worker pool — that was the meltdown.)
- **No event-loop blocking** — first-party signal is one batched Supabase query
  (was up to 100 per request) and recommendation logging is offloaded; both via
  `asyncio.to_thread` with reused singleton clients.
- **Node rate-limiter** caps per-IP abuse before it reaches Sling.

## Pre-launch checklist (go/no-go)

- [ ] Sling running with **≥2 workers** (4 recommended), `ENABLE_CRON` gated to one.
- [ ] **Anthropic tier confirmed** ≥ Tier 3 (≈4k Haiku RPM) — even with caching,
      cold-query bursts shouldn't 429. (If lower tier: caching + fail-fast still
      keep it up, just more rules-fallback under load.)
- [ ] `FINDER_URL` set so the PWA's CORS works in prod.
- [ ] All 3 Supabase migrations applied (`00014` no-match log, `00015`/`00016`
      grants) — **already applied to prod 2026-05-30**.
- [ ] MongoDB Atlas tier comfortable for ~20–50 qps (it is — 17 qps is trivial).
- [ ] Load-test once against staging at expected peak (use the harness pattern in
      this session: warm cache, then N concurrent).

## Known headroom (post-launch, not blockers)

- **Higher scale (1k req/*sec*)** needs rules-first hot path + horizontal scale +
  Anthropic provisioned throughput. Not a launch concern.
- **Recommendation-log write** is the per-request floor (~13 req/s/worker). If a
  single worker must go faster, make logging fire-and-forget (drops synchronous
  recId; needs a feedback-attribution rethink).
- **Outer-MMR data thinness** — 37 sparse stations (5–9 docs); run the committed
  `backfill_zomato_urls.py` + a targeted re-scrape to thicken them.
- **Cross-worker cache** — caches are per-worker (warm independently). A shared
  Redis cache would raise hit rates further if needed.
