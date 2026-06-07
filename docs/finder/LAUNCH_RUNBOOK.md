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

## 🧠 Cheap LLM that keeps Hinglish quality (recommended)

You stay fully AI-native but route the high-volume **parse + explain** to a
cheap model, keeping the **chat concierge** on Anthropic. Tested on 20 labeled
Hinglish queries (`scripts/eval_hinglish.py`):

| Model | Hinglish accuracy | $/M in·out |
|---|---|---|
| Haiku 4.5 | 92% | $1 / $5 |
| **gpt-4o-mini** | **92%** (ties Haiku) | **$0.15 / $0.60** ← use this |
| Groq Llama 3.3 70B | 54–65% | ~$0.6 / $0.8 (rejected — drops the area) |

**Production env (RECOMMENDED) — every query goes to ChatGPT first, rules are
the automatic safety net:**
```bash
FINDER_LLM_PROVIDER=openai
FINDER_LLM_MODEL=gpt-4o-mini
OPENAI_COMPAT_API_BASE=https://api.openai.com/v1
OPENAI_COMPAT_API_KEY=sk-...           # your OpenAI key (NOT in git)
FINDER_LLM_PARSE=always                # LLM-first; rules ONLY on LLM error (max_retries=0)
```
Why `always`, not `fallback`: the end-to-end smoke (`scripts/smoke_engine.py`)
scored **100% pass / 95% area** on `always` vs lower area accuracy on `fallback`
(in fallback, Hinglish "andheri **mein** biryani" skipped the LLM and picked the
wrong neighbourhood). With `max_retries=0`, a throttle/error still degrades to
the deterministic rules parser instantly — so rules are the LAST fallback, never
the first choice. The chat concierge stays on Anthropic.

Estimated cost at 1k/min on `always`: **~$500/month** (parse+explain), vs
~$8–28k all-Haiku. OpenAI has no $500/mo hard cap like Anthropic Tier 2. Drop to
`FINDER_LLM_PARSE=fallback` only if you need to cut cost further (accepts a small
Hinglish-area quality hit).

Re-test any model anytime: `python -m scripts.eval_hinglish` (see the script
header for per-provider env).

## 💸 Emergency $0-LLM lever (NOT the default — break-glass only)

> Not recommended for normal operation — we're AI-native, every query should hit
> the LLM. This is a kill-switch if the OpenAI bill or an outage forces it:
> `FINDER_LLM_PARSE=off` + `FINDER_LLM_EXPLAIN=off` runs pure rules (~80% quality,
> $0). Flip it back the moment the situation clears.

The paid Haiku calls only AUGMENT a free, built-in deterministic rules parser +
rule-based explainer. For a zero-cost launch, turn the LLM off:

```bash
ENABLE_CRON=false FINDER_LLM_PARSE=off FINDER_LLM_EXPLAIN=off \
  uvicorn src.app:app --host 0.0.0.0 --port 8080 --workers 4
```

- **$0 Anthropic cost** — the finder makes **zero** API calls, so you stay on
  **any tier (even Free)**; no rate-limit, no $500/mo spend-cap risk.
- **~80% of LLM quality** — pure rules parsing (≈ the v3.2 smoke-test level) +
  templated "why" lines. The gap is mainly some Hinglish/ambiguous queries.
- **Flip the LLM on later via env** (no redeploy) when revenue allows:
  `FINDER_LLM_PARSE=fallback` (Haiku only for queries rules can't parse — cheap
  middle ground) or `=always` (full quality).
- Safety backstop: set a low **customer spend limit** in the Anthropic console
  (e.g. $20) so you can never overspend even if the LLM is on.

Throughput is identical to LLM-on (the floor is the per-request analytics
write, not the LLM): ~14 req/s/worker → run ≥2 workers for 1k/min.

**Recommendation for 3–6 June:** launch with `FINDER_LLM_PARSE=off`
(or `fallback`) + `FINDER_LLM_EXPLAIN=off`. You stay on Tier 2 with no spend
risk, and can dial quality up post-launch once you see real traffic + revenue.

## Env knobs (all have safe defaults)

| Var | Default | Purpose |
|---|---|---|
| `ENABLE_CRON` | `true` | Set `false` on all but one Sling process |
| `FINDER_LLM_PROVIDER` | `anthropic` | `openai` to route parse/explain to gpt-4o-mini/Groq/etc. |
| `FINDER_LLM_MODEL` | Haiku | model id for the chosen provider (e.g. `gpt-4o-mini`) |
| `OPENAI_COMPAT_API_BASE` / `_KEY` | — | endpoint + key when `FINDER_LLM_PROVIDER=openai` |
| `FINDER_LLM_PARSE` | `always` | `off` (rules only, $0) / `fallback` (LLM only for hard queries) / `always` |
| `FINDER_LLM_EXPLAIN` | `always` | `off` (rules "why" line, $0) / `always` |
| `FINDER_LLM_MAX_RETRIES` | `0` | **Keep 0 for launch** — fail fast on 429 → rules fallback, no thread-pool meltdown |
| `FINDER_LLM_TIMEOUT` | `8` | Per-Haiku-call timeout (seconds) |
| `FINDER_FP_TTL` | `300` | First-party cache TTL (seconds); shared across requests |
| `RATE_LIMIT_FINDER_MAX` | `60` | Node per-IP /finder cap per minute |
| `FINDER_URL` | — | Set to the Finder PWA origin for prod CORS |
| `CONCIERGE_MODEL` | `gpt-4o-mini` | Cheap default chat model for `/finder/concierge`. `claude-*` → Anthropic; anything else → OpenAI-compatible (`OPENAI_COMPAT_API_BASE`/`_KEY`). |
| `CONCIERGE_MODEL_SMART` | `claude-haiku-4-5-20251001` | Escalation model for hard turns (long / multi-constraint). |
| `CONCIERGE_MAX_TOKENS` | `700` | Max output tokens per concierge reply. |

> **Concierge keys:** the Anthropic branch reads `settings.anthropic_api_key`
> (from `.env`, loaded by pydantic-settings), so a `claude-*` `CONCIERGE_MODEL`
> needs `ANTHROPIC_API_KEY` in Sling's `.env`. The OpenAI-compatible branch reads
> `OPENAI_COMPAT_API_BASE`/`OPENAI_COMPAT_API_KEY` from the process env (same as the
> finder hot-path parse/explain). The Node→Sling proxy gives `/finder/concierge`
> a 120s timeout (vs 15s for the fast endpoints) so a streaming multi-tool turn
> isn't severed mid-conversation.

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
