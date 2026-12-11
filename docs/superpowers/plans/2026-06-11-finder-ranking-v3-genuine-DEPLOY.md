# Ranking v3 "Genuine" + Conversation Layer — Deploy Notes

Branch: `feat/finder-ranking-v2` (local) · Commits `926d4008`…`5475e58e` (Phases 0–6).
Spec: `docs/superpowers/specs/2026-06-11-finder-ranking-v3-genuine-design.md`.
Everything is **flag-gated OFF by default** — deploying the code changes nothing
until flags flip.

## Flags (brain env / systemd)
| Flag | Default | What it turns on |
|------|---------|------------------|
| `FINDER_RANKING_V3` | off | evidence scoring (shrunk quality, earned fraud check, gated negatives), table-driven enrichment retrieval, geo tiers + widen re-query, specificity-tightened rotation, tierInfo/thin/widenAvailable/judgeReasons response fields |
| `FINDER_JUDGE` | off | the LLM judge (requires V3; reorder-only, deadline-raced) |
| `JUDGE_DEADLINE_S` | 0.6 | judge deadline; cold provider calls run ~2-3s so the judge mostly lands via cache/warm connections at 0.6 — raise to ~1.5 to trade tail latency for hit-rate |
| `JUDGE_MODEL` | llm_client default | judge model override |
| `FINDER_CONCIERGE_V3` | off | LLM-first turn routing with the session ledger (positional refs, register mirroring); falls through to v2 then v1 on any failure |
| `CONCIERGE_V3_MODEL` | llm_client default | v3 turn-router model override |

## Rollout order
1. Deploy code with all three new flags **off** → zero behavior change (verified:
   golden 4/4 on the v2-only config; v2 scoring asserted numerically byte-identical).
2. Run the golden suite ON THE PROD BOX: `FINDER_RANKING_V2=1 PYTHONPATH=. .venv-prod/bin/python tools/golden_queries.py` → 4/4.
3. Flip `FINDER_RANKING_V3=1`, restart brain, golden again (4/4), then watch the
   scoreboard one week: refine-rate ↓, "not this"-rate ↓, widen-accept rate,
   direction-taps per **seen** impression ↑ (finder_events / demand-receipts rollup —
   `search_impression` rows now carry `props.seen=true` for rail surfaces).
4. Flip `FINDER_JUDGE=1` (optionally `JUDGE_DEADLINE_S=1.5` initially), watch
   `judgeReasons` land-rate.
5. Flip `FINDER_CONCIERGE_V3=1`.

## PWA rebuild required
Rail UX (all results as full swipe cards + tier headings + widen tap), seen-based
impressions, ContextBar, Hinglish starter guideway + one-time tips + help chip,
LocationSoftAsk on /find. PWA is backward-compatible with a flag-off brain
(tierInfo absent → rail renders without header, widen CTA hidden).

## Verification state (2026-06-11, study box)
- Brain: 161 targeted tests green (1 documented pre-existing failure:
  `test_ranking_v3.py::test_build_base_filter_area_only`); 901 collect (2
  documented pre-existing collection errors: test_boundary, test_zomato_scrape).
- Golden: 4/4 on both flag configs. Live-verified: "sushi Mira Road" serves
  tier:here locals + widen tap returns KOKO/Megumi/Vietnom cross-city; judge
  (generous deadline) correctly puts the sushi specialist above the famous bar.
- PWA: 268/268, build clean.

## Known follow-ups (not blockers)
- Review-deepening scrape (spec §9): 30–50 reviews for divergent-headline +
  high-traffic places — gives the earned fraud check evidence to fire on. The
  check currently fires on ~nobody (sample_n mostly < 25): safe (UK14-class
  false accusations are dead) but toothless against real inflation until the
  scrape runs.
- v3 concierge response doesn't yet echo the ledger axes; the PWA ContextBar
  derives area/dietary client-side (card tierInfo + plate). Echo can come with
  the first v3-on iteration.
- UK14 ranks mid-pool even in v3 (genuine negative signals + modest match
  strength); the tier layer is what surfaces same-sub-area places when
  searching from Mahavir Nagar.
