# Phase A — Shared Voice Engine Spine (+ real-Sarvam measurement) — Design

**Date:** 2026-07-16
**Status:** Design / brainstorming output. Precedes the implementation plan.
**Branch:** `sling-kds-voice`.
**Parent spec:** `2026-07-14-sling-unified-voice-floor-kitchen-design.md` (this is Phase A of that roadmap).
**Scope decision:** Option **B** — the engine spine **plus a thin real-Sarvam measurement slice**, so cost and latency are validated with real numbers before the shape is committed. (Option A, pure refactor, would leave both unvalidated until Phase B.)

---

## 1. Why this phase exists

The unified spec estimates latency (~700 ms p50) and cost (~₹500/restaurant/mo) from docs, not measurement. Two decisions hang on numbers we don't have yet:

- **Transport:** the parent spec §3 says "no WebSocket, batch REST" (inherited from KDS v1). We since found Sarvam ships a **streaming WebSocket** STT (`saaras:v3` codemix) with configurable server VAD. Streaming is the cheapest large latency lever — *if* the measured saving is real and *if* it doesn't bill materially more.
- **Cost:** the model turns on STT ₹/hr (a ₹30 vs ₹90/hr discrepancy exists across sources) and on whether streaming bills connection-time or audio-duration.

Phase A builds the generalized engine **and** a measurement harness that answers both with real audio, then rewrites spec §3 and §9 from facts.

**One principle:** everything lives behind the existing `voiceProvider` contract, so the kitchen path (39 passing tests) never regresses and providers (Sarvam / mock / Piper) stay swappable.

## 2. What exists today (grounding)

The engine is ~150 lines across four pure, tested files:

- `commandGrammar.js` — flat kitchen-only `GRAMMAR` array; `matchCommand(transcript)` → `{ intent, matched }`; negation guard so "ready nahi" never marks done.
- `voiceRouter.js` — `routeUtterance(transcript)` → `command | question | wake | unknown | none`; wake word "sling".
- `voiceSession.js` — **misnamed**; it is the pure `intentToAction(intent, ctx)` mapper (kitchen intents → action descriptors). No session/arbitration code exists anywhere.
- `voiceProvider.js` — contract + mock. **Already declares a streaming seam:** `transcribeStream() → AsyncIterable<{ transcript, isFinal }>`. Backed only by the mock today.
- `providers/sarvam.js` — **batch only** (`transcribe(audioBuffer)` via multipart POST). Its comment "no public WS streaming yet" is now outdated. Streaming is net-new code.

**Setup note:** the `sling-kds-voice` worktree has **no `.env`** (gitignored, doesn't come across `git worktree add`). `SARVAM_API_KEY` exists in the main repo's `server/.env` and six sibling worktrees. Phase A's first step is copying `server/.env` in.

## 3. Deliverables

1. **Surface-tagged grammar** — intents carry `surface: 'kitchen' | 'floor' | 'inventory'`; router matches only the caller's surface. Kitchen intents unchanged.
2. **Real Sarvam provider, both transports** — add `transcribeStream` (WebSocket, `saaras:v3` codemix) alongside batch `transcribe`, both behind the contract.
3. **Two real intents end-to-end** — kitchen `done` (existing) + floor `add_item` (new, with minimal menu-index resolution).
4. **Latency + cost instrumentation** — per-stage timers → structured records; `summarize()` prints p50/p95 latency-from-end-of-speech + estimated ₹/utterance.
5. **Arbitration module** — per-device single-listener registry (§5 of parent) as a standalone, unit-tested unit. **Live two-surface handoff testing is deferred to Phase B** (needs two real UIs); Phase A builds and unit-tests the model.
6. **No production UI** — a throwaway harness (node script feeding recorded WAVs) is the only "UI" and is not shipped.

## 4. Architecture & components

```
commandGrammar.js       REFACTOR  flat kitchen list → surface-tagged registry
                                  matchCommand(transcript, { surface })
voiceRouter.js          EXTEND    load surface → match that surface's intents;
                                  add_item extracts { itemPhrase, qty, variant, modifiers }
intentToAction.js       RENAME    (from voiceSession.js — the misnamed pure mapper)
                                  add floor cases: add_item → { action:'add_line', ... }
menuIndex.js            NEW       pure: normalized name→item lookup from a menu;
                                  resolve(phrase) → { itemId, score } | miss  (exact+fuzzy, NO LLM)
arbitration.js          NEW       per-device single-listener registry (§5):
                                  acquire/release/isOwner keyed by
                                  (restaurantId, deviceId, surface). Pure.
providers/sarvam.js     EXTEND    add transcribeStream() (WS, saaras:v3 codemix)
                                  alongside existing batch transcribe()
metrics/voiceLatency.js NEW       stage timers → records; summarize() → p50/p95 + ₹
harness/                NEW       throwaway: feed recorded WAVs through both transports,
                                  both intents; emit the measurement table. Not shipped.
```

The `voiceProvider` contract is the seam; nothing above knows which provider backs it. This keeps kitchen regression-safe and lets the harness swap providers freely.

**Design-for-isolation notes:**
- `menuIndex` and `arbitration` are pure, dependency-free, and testable in isolation.
- `commandGrammar` stays pure (no server deps) so it can later be exported to the client for local matching (parent §9a Lever 1) without a rewrite — Phase A does not wire a client, but must not foreclose it.
- Renaming `voiceSession.js` → `intentToAction.js` fixes a real misnomer while the file is small; update the KDS import site in the same change.

## 5. Data flow (the measurement path)

```
recorded WAV (representative floor/kitchen audio, incl. noisy samples)
   │
   ├─► BATCH path:   POST multipart → Sarvam → transcript        [stamp t_stt]
   └─► STREAM path:  WS frames → Sarvam → partials + final       [stamp t_first_partial, t_final]
   │
   ▼
routeUtterance(transcript, { surface })                          [stamp t_match]
   │  kitchen 'done'   → intentToAction → { mark_ready }
   │  floor 'add_item' → menuIndex.resolve(phrase) → { add_line, itemId, qty }  [stamp t_resolve]
   ▼
voiceLatency.record({ transport, surface, stages… })
   ▼
summarize() → table: transport × p50/p95 latency-from-end-of-speech × est ₹/utterance
             + item-resolution accuracy (floor): hit / miss / wrong-item
```

**What it answers:** (1) batch vs streaming — real latency saving and whether streaming bills more; (2) does Hinglish STT resolve real menu-item names reliably, or is item-resolution the main Phase B hardening target.

## 6. Testing & success criteria

**Unit (mock provider, no network, CI-safe):**
- `commandGrammar` — kitchen intents still match (regression; the 39 existing tests stay green); floor intents match under `surface:'floor'`; a floor intent does **not** match under `surface:'kitchen'` and vice-versa.
- `menuIndex` — exact match; fuzzy match; ambiguous → miss; empty → miss.
- `arbitration` — one owner per device; acquiring while another surface owns fails; release frees it; different devices never contend.
- `intentToAction` — new floor cases map correctly; kitchen cases unchanged.

**Measurement (real Sarvam; run manually with the key + free credits; NOT in CI):**
- The harness produces the transport-comparison table + item-resolution accuracy.
- Success = we can state real p50/p95 and real ₹/utterance per transport and give a **go/no-go on streaming**.

**Phase A is done when:** kitchen tests green (zero regression), floor grammar + resolution unit-tested, arbitration unit-tested, and the measurement table exists with real numbers sufficient to rewrite parent spec §3 (transport) and §9 (cost).

## 7. Explicitly out of scope (Phase B+)

- Any shipped floor/kitchen UI, `useSlingVoice` hook, live mic loop.
- Wiring floor intents to the real cart/settle/print paths.
- Live multi-surface arbitration handoff (built here as a model, tested live in B).
- Delivery capture, inventory intents, wake-word, native app.
- LLM item-resolution (Phase A resolution is exact+fuzzy only).

## 7a. Measurement results (2026-07-16, 17 real Hinglish clips)

First real run against Sarvam. Findings, most important first:

1. **STT mode `codemix` was wrong; `translit` is correct.** codemix returns **native script** ("हो गया", "मसाला चाय", and worse — short Hindi phrases misdetected as Gujarati/Bengali: "પંચ કરો", "মাস আলা চায়"). Our romanized grammar + menu index cannot match native script → **kitchen intents 0% (all `undefined`), floor resolution 50%.** Switching to `mode=translit` romanizes everything ("Ho gaya", "Masala chai") → **kitchen intents 100%, floor resolution 83% clean / 100% noisy.** Fixed: `sarvam.js` default is now `translit`. **This is the headline result — the whole measurement paid for itself here.**

2. **Batch STT is fast and accurate.** From end of the call: **p50 ~300–480 ms, p95 ~840 ms** (well under the 700/1500 target). Transcription quality is high even on the noisy pass ("Punch karo", "Ek cold coffee" recovered under noise). Batch is the working, shippable transport.

3. **Streaming does not work yet.** `transcribeStream` returned **empty for every clip** — the WebSocket frame/handshake protocol I inferred from docs does not match Sarvam's actual wire format (likely needs a JSON config/start frame + a different response envelope). The "faster" stream latency (138 ms p50) is meaningless — it is just how fast the socket opens and closes with no result. **Deferred:** batch at ~300 ms p50 is already perceived-instant with earcons, so streaming is a later optimization needing the real WS reference, not a blocker.

4. **Cost compute confirmed (not billing).** Harness estimate ≈ **₹0.03 per ~4 s utterance** at ₹30/hr — consistent with the ₹30/hr line, not ₹90. This validates the *compute* model; the ₹30-vs-₹90 billing question still needs a real invoice.

5. **Two small real bugs surfaced (Phase B polish, not blockers):**
   - **`punch` ↔ "paanch" homophone.** "Punch karo" was sometimes heard as "Paanch karo"; because `paanch`=5 is a number word, `parseAddItem` took it as qty 5 + item "karo" → wrong add_item. Mitigation for B: don't treat a leading number word as qty when the remainder is a single non-resolving token; check fixed floor commands even under a leading numeral.
   - **Fuzzy resolution earns its keep.** "Cold coffee" misheard as "gold coffee" still resolved correctly (1-char Levenshtein) — evidence the conservative fuzzy threshold is pulling real weight.

**Net:** the engine spine works end-to-end on real voice with one config fix (translit). Transport decision: **ship batch; defer streaming pending the real WS protocol.** Update parent spec §3 accordingly (batch, not "no-WebSocket-batch-only-forever" — streaming stays a live option once the protocol is nailed).

## 8. Risks

- **Item-resolution accuracy is the real unknown** — command words are short/distinct; menu names are longer and collidable. If accuracy is poor, Phase B needs a disambiguation UX (parent §12 decision #2). The harness surfaces this early — that is a feature of this phase.
- **Streaming billing shape** — if Sarvam bills connection-time not audio-duration, the local-VAD-gates-the-stream rule (parent §9a Lever 1) becomes even more load-bearing. The harness measures actual billed usage against the free credits.
- **Worktree `.env`** — missing key is the most likely "it doesn't work" cause; called out as step 1.
